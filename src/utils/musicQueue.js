// Per-guild music queue manager built on @discordjs/voice + @distube/ytdl-core.
const errorLogger = require('./errorLogger');
const { describeError } = require('./describeError');
// One queue per guild: { connection, player, queue: [], textChannel, playing }.
// src/utils/youtube.js wraps ytdl-core for search + streaming; no API keys
// are needed for it. (play-dl was dropped in 1.15.11 — its extraction broke.)
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  VoiceConnectionDisconnectReason,
  entersState,
} = require('@discordjs/voice');
const youtube = require('./youtube');
const db = require('./database');
const { infoEmbed, errorEmbed } = require('./embeds');
const config = require('./config');
const { isSpotifyUrl, resolveSpotifyUrl } = require('./spotify');
const { filterArgs } = require('./musicFilters');
const { StreamType } = require('@discordjs/voice');
const { PermissionFlagsBits } = require('discord.js');

const queues = new Map();

// 2.0.0 (M-27): in-flight joins, one promise per guild. createQueue used
// to queues.set() synchronously BEFORE awaiting entersState(Ready), so a
// second /play during the join window saw a half-ready queue, pushed its
// track, and playNext threw VOICE_NOT_READY and destroyed the connection
// the first join was still establishing. Now the queue is only published
// once the connection is Ready, and concurrent joiners await the same
// promise instead of creating/using a half-ready queue.
const joining = new Map(); // guildId -> Promise<{ ok, queue?, reason? }>

function getQueue(guildId) {
  return queues.get(guildId);
}

// Join (or wait for an in-flight join) and return the ready queue.
// Shared by addTrack, joinVoice, and 24/7 (music247.js) — one mechanism
// for every path that can race a join (M-27/M-28).
async function ensureJoined(guildId, voiceChannel, textChannel) {
  const existing = queues.get(guildId);
  if (existing) {
    if (existing.connection.state.status === VoiceConnectionStatus.Destroyed) destroyQueue(guildId);
    else return { ok: true, queue: existing };
  }
  const inflight = joining.get(guildId);
  if (inflight) return inflight;
  const promise = (async () => {
    try {
      return await createQueue(guildId, voiceChannel, textChannel);
    } catch (err) {
      errorLogger.log({ level: 'error', guildId, commandName: 'play', message: `Voice join failed: ${describeError(err)}`, stack: err?.stack, context: { source: 'oracle-raven' } });
      return { ok: false, reason: JOIN_FAILED_REASON };
    }
  })();
  joining.set(guildId, promise);
  try { return await promise; } finally { joining.delete(guildId); }
}

// The bot must be able to Connect and Speak in the target voice channel.
// Checked before any join attempt so a missing permission is a clear error
// instead of a silent failed join (1.15.17).
function hasVoicePerms(voiceChannel) {
  const me = voiceChannel.guild?.members?.me;
  const perms = voiceChannel.permissionsFor?.(me);
  return !!perms?.has([PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]);
}

const JOIN_FAILED_REASON = 'Could not join the voice channel. Check my permissions and try again.';
const NO_VOICE_PERMS_REASON = 'I need Connect and Speak permission in that voice channel.';

// Voice-connection diagnostics (1.15.20): log every connection state
// transition at warn level so a stalled join is diagnosable from
// /staff/errors instead of leaving the console silent. Status + disconnect
// reason/close code ONLY — never joinConfig.token or the voice server
// endpoint token (the 1.15.19 scrubber is a backstop, not a reason to log
// secrets). Disconnect reasons per @discordjs/voice: 0 WebSocketClose
// (closeCode present), 1 AdapterUnavailable, 2 EndpointRemoved, 3 Manual.
function describeVoiceState(state) {
  if (!state || typeof state.status !== 'string') return 'unknown';
  let desc = state.status;
  if (state.status === VoiceConnectionStatus.Disconnected) {
    const reasonName = VoiceConnectionDisconnectReason[state.reason] ?? state.reason;
    desc += ` (reason=${reasonName}`;
    if (typeof state.closeCode === 'number') desc += `, closeCode=${state.closeCode}`;
    desc += ')';
  }
  return desc;
}

function logVoiceTransition(guildId, channelId, oldState, newState) {
  errorLogger.log({
    level: 'warn', guildId, commandName: 'play',
    message: `Voice ${describeVoiceState(oldState)} -> ${describeVoiceState(newState)} in #${channelId}`,
  });
}

// Voice gateway close codes (Discord voice docs). The two that matter most
// for the live join failure: 4004/4006 = the server rejected the Identify,
// 1006 = the transport dropped with no close frame at all.
function describeVoiceCloseCode(code) {
  const meanings = {
    1000: 'normal closure',
    1001: 'going away',
    1006: 'abnormal closure — transport dropped, no close frame (network/middlebox killed the connection)',
    1011: 'server error',
    1012: 'service restart',
    1015: 'TLS handshake failure',
    4001: 'unknown opcode',
    4002: 'failed to decode payload',
    4003: 'not authenticated',
    4004: 'authentication failed — server rejected the Identify',
    4005: 'already authenticated',
    4006: 'session no longer valid — server rejected the Identify',
    4009: 'session timed out',
    4011: 'server not found',
    4012: 'unknown protocol',
    4014: 'disconnected by server — do not reconnect',
    4015: 'voice server crashed',
    4016: 'unknown encryption mode',
  };
  return meanings[code] ?? 'unknown close code';
}

// Diagnostics (1.15.40): the Networking instance emits a 'close' event
// carrying the voice WebSocket close code, but the library consumes it
// internally (VoiceConnection.onNetworkingClose) and — except for 4014 —
// the code is never stored on the connection state, so the stateChange
// stream can show a join die (connecting -> signalling, then the 10s
// timeout) without ever saying why. A second one-time listener on the same
// instance is harmless (EventEmitter supports several) and fires alongside
// the library's own `once`. Attach it once per Networking instance: a
// rejoin creates a new one, and the old instance is destroyed without
// emitting 'close', so the listener dies with it and never leaks. The log
// line carries no token — a close code is just a number.
function attachNetworkingCloseLogger(networking, previousNetworking, guildId, channelId) {
  if (!networking || networking === previousNetworking) return;
  if (typeof networking.once !== 'function') return;
  networking.once('close', (code) => {
    errorLogger.log({
      level: 'warn', guildId, commandName: 'play',
      message: `Voice WebSocket closed in #${channelId} — close code ${code} (${describeVoiceCloseCode(code)})`,
    });
  });
}

async function createQueue(guildId, voiceChannel, textChannel) {
  if (!hasVoicePerms(voiceChannel)) {
    return { ok: false, reason: NO_VOICE_PERMS_REASON };
  }
  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    // Diagnostics (1.15.22): debug:true makes the lib emit 'debug' events
    // (incoming WS packets, networking state changes) on the connection.
    debug: true,
  });
  // Diagnostics (1.15.20): record every state transition so a join that
  // stalls (e.g. stuck in Connecting) or drops (Disconnected + close code)
  // leaves a trace in the error logs. Attached immediately — the first
  // signalling -> connecting transition happens fast.
  connection.on('stateChange', (oldState, newState) => {
    logVoiceTransition(guildId, voiceChannel.id, oldState, newState);
    // Diagnostics (1.15.40): a Networking instance appears on the new state
    // when the lib configures one (fresh join or rejoin) — hook its 'close'
    // event so the voice WebSocket close code is logged, not lost.
    attachNetworkingCloseLogger(newState.networking, oldState.networking, guildId, voiceChannel.id);
  });
  // Diagnostics (1.15.22): the voice WebSocket opens, sends IDENTIFY and
  // dies ~30ms later with no close code visible in the stateChange stream,
  // so capture the next best evidence — the lib's debug stream. It shows
  // incoming packets (`<< {...}`: HELLO op 8 = identify accepted, READY
  // op 2) and networking state changes. Outgoing packets (`>>`) are
  // dropped outright: the identify carries the voice session token.
  // Incoming packets carry no token (verified against the installed
  // @discordjs/voice source: HELLO/READY contain heartbeat interval,
  // ssrc, ip, port and modes only), and every line still passes through
  // the 1.15.19 scrubText() inside errorLogger.log(). Capped at 500 chars
  // so the logs don't balloon.
  connection.on('debug', (message) => {
    if (typeof message !== 'string' || message.includes('>>')) return;
    errorLogger.log({
      level: 'warn', guildId, commandName: 'play',
      message: `Voice debug in #${voiceChannel.id}: ${message.slice(0, 500)}`,
    });
  });
  // Crash guard + diagnostics (1.15.22): the connection re-emits
  // networking errors as 'error', and an EventEmitter 'error' with no
  // listener throws. Log the error code explicitly (ECONNRESET/EPIPE/
  // ETIMEDOUT) so a network RST is distinguishable from a clean server
  // close (a clean close emits no error event at all).
  connection.on('error', (err) => {
    const code = err && typeof err.code === 'string' ? ` [${err.code}]` : '';
    errorLogger.log({
      level: 'error', guildId, commandName: 'play',
      message: `Voice connection error${code}: ${err?.message ?? 'Unknown voice error'}`,
      stack: err?.stack,
    });
  });
  const player = createAudioPlayer();
  connection.subscribe(player);
  // M-27: the queue object exists now (listeners attach to it), but it is
  // only published to `queues` once the connection is Ready — a
  // half-ready queue must never be visible to a concurrent /play.
  const queue = { connection, player, queue: [], textChannel, playing: null, filter: 'off', playingStartedAt: null, pausedAt: null, idleTimer: null };

  player.on(AudioPlayerStatus.Idle, () => {
    playNext(guildId);
  });
  player.on('error', (err) => {
    errorLogger.log({ level: 'error', guildId, commandName: 'play', message: `Music player error: ${describeError(err)}`, stack: err.stack, context: { source: 'oracle-raven' } });
    if (queue.textChannel) queue.textChannel.send({ embeds: [errorEmbed('Playback error', '⚠️ Something went wrong playing that track — skipping it.')] }).catch(() => {});
    playNext(guildId);
  });
  connection.on(VoiceConnectionStatus.Disconnected, () => {
    // Loud disconnect (1.15.17): don't silently vanish mid-song — tell the
    // text channel the music stopped. Silent when idle (stop/idle destroy
    // goes through Destroyed, not Disconnected, so this only fires on real
    // drops, e.g. being kicked from the channel).
    const wasPlaying = !!queue.playing;
    const channel = queue.textChannel;
    destroyQueue(guildId);
    if (wasPlaying && channel) {
      channel.send({ embeds: [errorEmbed('Left voice', '⚠️ I was disconnected from the voice channel — the music stopped. Use /music play to start again.')] }).catch(() => {});
    }
  });

  // The player can reach Playing even on a dead connection, so the join must
  // be confirmed here — a queue that never became Ready is a join failure,
  // not a queue (1.15.17).
  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 10_000);
  } catch {
    // Log where the connection stalled (1.15.20) — the 10s timeout with
    // nothing in the console is exactly the blind spot Ace hit on 1.15.18.
    errorLogger.log({
      level: 'error', guildId, commandName: 'play',
      message: `Voice join timed out after 10s — stuck in ${connection.state?.status ?? 'unknown'} (channel ${voiceChannel.id})`,
    });
    // The queue was never published, so destroyQueue would be a no-op —
    // destroy the connection directly.
    try { connection.destroy(); } catch {}
    return { ok: false, reason: JOIN_FAILED_REASON };
  }
  // Only now is the queue visible to other callers (M-27).
  queues.set(guildId, queue);
  return { ok: true, queue };
}

const VOICE_NOT_READY = 'VOICE_NOT_READY';

// L-36: the idle-destroy timer handle lives on the queue object and is
// cleared whenever the queue is destroyed or a track is added/starts, so
// a stale timer can never destroy a NEW queue up to 60s early.
function clearIdleTimer(queue) {
  if (queue?.idleTimer) { clearTimeout(queue.idleTimer); queue.idleTimer = null; }
}

// Returns true when a track started playing, 'voice-failed' when the voice
// connection was not Ready (join failure), false when nothing started
// (empty queue, no queue). Callers that need the outcome (addTrack) await
// it; fire-and-forget callers (Idle handler, player error handler) ignore it.
async function playNext(guildId) {
  const queue = queues.get(guildId);
  if (!queue) return false;
  const next = queue.queue.shift();
  if (!next) {
    queue.playing = null;
    // Stay connected for a bit in case more songs come; destroy after 60s idle.
    // 24/7 mode (1.12.1): never destroy — the bot sits in the channel.
    // L-36: one timer per queue, stored on it and cleared on destroy/add
    // — the callback also checks it is still the same queue object, so a
    // stale timer from a previous queue can never kill a new one.
    clearIdleTimer(queue);
    queue.idleTimer = setTimeout(async () => {
      queue.idleTimer = null;
      const q = queues.get(guildId);
      if (!q || q !== queue || q.playing || q.queue.length !== 0) return;
      const { getGuildSettings } = require('./guildSettings');
      const s = await getGuildSettings(guildId).catch(() => null);
      if (s?.music247Enabled) return;
      destroyQueue(guildId);
    }, 60_000);
    return false;
  }
  clearIdleTimer(queue);
  queue.playing = next;
  queue.playingStartedAt = Date.now();
  queue.pausedAt = null;
  try {
    // Gate the announcement on the CONNECTION, not just the player: the
    // player can reach Playing on a dead connection, which used to post
    // "Now playing" while the bot was not in the channel (1.15.17).
    if (queue.connection.state.status !== VoiceConnectionStatus.Ready) {
      throw new Error(VOICE_NOT_READY);
    }
    const stream = await youtube.stream(next.url);
    const args = filterArgs(queue.filter);
    let resource;
    if (args) {
      // Filter on: re-encode the track through FFmpeg with the filter.
      // prism-media pipes the source stream through ffmpeg; on failure we
      // fall back to the unfiltered stream below.
      try {
        const { FFmpeg } = require('prism-media');
        const ffmpegArgs = ['-analyzeduration', '0', '-loglevel', '0'];
        if (stream.ffmpegInputFormat) ffmpegArgs.push('-f', stream.ffmpegInputFormat);
        ffmpegArgs.push('-i', '-', '-af', args, '-f', 's16le', '-ar', '48000', '-ac', '2');
        const transcoder = new FFmpeg({ args: ffmpegArgs });
        stream.stream.pipe(transcoder);
        transcoder.on('error', () => {});
        resource = createAudioResource(transcoder, { inputType: StreamType.Raw });
      } catch {
        resource = createAudioResource(stream.stream, { inputType: stream.type });
      }
    } else {
      resource = createAudioResource(stream.stream, { inputType: stream.type });
    }
    queue.player.play(resource);
    await entersState(queue.player, AudioPlayerStatus.Playing, 10_000);
    if (queue.connection.state.status !== VoiceConnectionStatus.Ready) {
      throw new Error(VOICE_NOT_READY);
    }
    db.incrementSongsPlayed(guildId);
    if (queue.textChannel) {
      queue.textChannel.send({ embeds: [infoEmbed('Now playing', `▶️ **${next.title}**`)] }).catch(() => {});
    }
    return true;
  } catch (err) {
    if (err.message === VOICE_NOT_READY) {
      // Join failure, not a bad track: clear the phantom "playing" entry,
      // tell the text channel plainly, and destroy the dead queue — do not
      // post "Now playing", do not count the song, do not try the next track
      // (it would fail the same way).
      errorLogger.log({ level: 'error', guildId, commandName: 'play', message: `Voice connection not ready for ${next.url} — join failed (stuck in ${queue.connection.state?.status ?? 'unknown'})` });
      queue.playing = null;
      if (queue.textChannel) queue.textChannel.send({ embeds: [errorEmbed('Could not join voice', `⚠️ ${JOIN_FAILED_REASON}`)] }).catch(() => {});
      destroyQueue(guildId);
      return 'voice-failed';
    }
    errorLogger.log({ level: 'error', guildId, commandName: 'play', message: `Failed to play ${next.url}: ${describeError(err)}`, stack: err.stack, context: { source: 'oracle-raven' } });
    if (queue.textChannel) queue.textChannel.send({ embeds: [errorEmbed('Playback error', `⚠️ Couldn't play **${next.title}** — skipping it.`)] }).catch(() => {});
    return playNext(guildId);
  }
}

async function addTrack(guildId, voiceChannel, textChannel, query, options = {}) {
  const maxQueue = (config.music && config.music.maxQueueSize) || 25;
  let queue = queues.get(guildId);
  if (!queue) {
    // M-27: concurrent /play calls share one in-flight join promise.
    const created = await ensureJoined(guildId, voiceChannel, textChannel);
    if (!created.ok) return { added: false, reason: created.reason };
    queue = created.queue;
  }

  if (queue.queue.length >= maxQueue) {
    return { added: false, reason: `Queue is full (max ${maxQueue} tracks).` };
  }
  // Public-hosting abuse cap: one user can't fill the whole queue.
  // Playlist loads bypass (loading your own saved playlist is the point).
  const maxPerUser = (config.music && config.music.maxTracksPerUser) || 5;
  if (options.requestedBy && !options.bypassUserCap) {
    const mine = queue.queue.filter((t) => t.requestedBy === options.requestedBy).length
      + (queue.playing?.requestedBy === options.requestedBy ? 1 : 0);
    if (mine >= maxPerUser) {
      return { added: false, reason: `You already have ${mine} tracks in the queue (max ${maxPerUser} per person) — let some play first.` };
    }
  }

  // Resolve the query: direct URL, Spotify link (looked up on YouTube —
  // Spotify audio itself is never streamed), or a YouTube search via youtube.js.
  let url = query;
  let title = query;
  let durationSec = null;
  let spotifyNote = null;
  if (isSpotifyUrl(query)) {
    const resolved = await resolveSpotifyUrl(query);
    if (!resolved?.query) return { added: false, reason: 'Could not read that Spotify link. Try a Spotify track URL, or search by name instead.' };
    const results = await youtube.search(resolved.query, { limit: 1 });
    if (!results.length) return { added: false, reason: `Could not find "${resolved.title}" on YouTube.` };
    url = results[0].url;
    title = results[0].title || resolved.title;
    durationSec = results[0].durationInSec || null;
    spotifyNote = resolved.kind === 'track'
      ? `Spotify track "${resolved.title}" — matched on YouTube (Spotify audio is not streamed directly).`
      : `Spotify ${resolved.kind} "${resolved.title}" — matched its top YouTube result (playlists/albums can't be expanded without a Spotify API key).`;
  } else if (!/^https?:\/\//i.test(query)) {
    const results = await youtube.search(query, { limit: 1 });
    if (!results.length) return { added: false, reason: `No results found for "${query}".` };
    url = results[0].url;
    title = results[0].title || query;
    durationSec = results[0].durationInSec || null;
  } else {
    const info = await youtube.videoInfo(url).catch(() => null);
    if (info?.title) title = info.title;
    if (info?.durationInSec) durationSec = info.durationInSec;
  }

  // Duration cap (public hosting): no 10-hour videos holding voice.
  const maxMinutes = (config.music && config.music.maxTrackMinutes) || 120;
  if (durationSec && durationSec > maxMinutes * 60) {
    return { added: false, reason: `That track is over ${maxMinutes} minutes — queue something shorter.` };
  }
  // Re-check caps after the async resolve: concurrent /play calls all
  // passed the first check before any of them pushed.
  if (queue.queue.length >= maxQueue) {
    return { added: false, reason: `Queue is full (max ${maxQueue} tracks).` };
  }
  if (options.requestedBy && !options.bypassUserCap) {
    const maxPerUser = (config.music && config.music.maxTracksPerUser) || 5;
    const mine = queue.queue.filter((t) => t.requestedBy === options.requestedBy).length
      + (queue.playing?.requestedBy === options.requestedBy ? 1 : 0);
    if (mine >= maxPerUser) {
      return { added: false, reason: `You already have ${mine} tracks in the queue (max ${maxPerUser} per person) — let some play first.` };
    }
  }
  const track = { title, url, durationSec, requestedBy: options.requestedBy || null };
  queue.queue.push(track);
  // L-36: a track arriving while idle cancels the pending destroy.
  clearIdleTimer(queue);
  if (!queue.playing) {
    // Await the start so a failed join is reported to the caller instead of
    // a phantom "Now playing" (1.15.17). Only a voice failure flips the
    // result to added: false — a normal stream failure still returns
    // added: true (the track was queued, it just couldn't play, and the
    // queue moved on to the next track). The queue-gone check covers the
    // race where the connection dropped mid-resolution and the Disconnected
    // handler destroyed the queue under us.
    const started = await playNext(guildId);
    if (started === 'voice-failed' || !queues.get(guildId)) return { added: false, reason: JOIN_FAILED_REASON };
  }
  return { added: true, track, position: queue.queue.length, spotifyNote };
}

// Join (or move to) a voice channel without playing anything, for /music
// join. Reuses the same fixed join path as addTrack: permission check,
// await Ready, clear error on failure. Returns
// { joined: true, already?: boolean, moved?: boolean } or
// { joined: false, reason }.
async function joinVoice(guildId, voiceChannel, textChannel) {
  // M-27: if a join is already in flight for this guild, wait for it
  // instead of moving/creating a second connection mid-join.
  if (joining.has(guildId)) {
    const created = await joining.get(guildId);
    if (!created.ok) return { joined: false, reason: created.reason };
    const q = queues.get(guildId);
    if (q) {
      q.textChannel = textChannel;
      return { joined: true, already: q.connection.joinConfig?.channelId === voiceChannel.id };
    }
  }
  const existing = queues.get(guildId);
  if (existing) {
    const currentChannelId = existing.connection.joinConfig?.channelId;
    const status = existing.connection.state.status;
    if (currentChannelId === voiceChannel.id && status === VoiceConnectionStatus.Ready) {
      existing.textChannel = textChannel;
      return { joined: true, already: true };
    }
    if (status === VoiceConnectionStatus.Destroyed) {
      destroyQueue(guildId);
    } else {
      // Move the existing connection (joinVoiceChannel reuses it and sends
      // the move payload; the player stays subscribed). Same guards as a
      // fresh join.
      if (!hasVoicePerms(voiceChannel)) return { joined: false, reason: NO_VOICE_PERMS_REASON };
      try {
        joinVoiceChannel({
          channelId: voiceChannel.id,
          guildId,
          adapterCreator: voiceChannel.guild.voiceAdapterCreator,
        });
        await entersState(existing.connection, VoiceConnectionStatus.Ready, 10_000);
      } catch {
        return { joined: false, reason: JOIN_FAILED_REASON };
      }
      existing.textChannel = textChannel;
      return { joined: true, moved: true };
    }
  }
  const created = await ensureJoined(guildId, voiceChannel, textChannel);
  if (!created.ok) return { joined: false, reason: created.reason };
  return { joined: true, moved: false };
}

// Current track + progress for /nowplaying. Returns null when idle.
// L-24: while paused the elapsed clock freezes at the pause instant.
function getNowPlaying(guildId) {
  const queue = queues.get(guildId);
  if (!queue || !queue.playing) return null;
  const endMs = queue.pausedAt ?? Date.now();
  const elapsedSec = queue.playingStartedAt ? Math.floor((endMs - queue.playingStartedAt) / 1000) : 0;
  return {
    track: queue.playing,
    elapsedSec,
    durationSec: queue.playing.durationSec || null,
    queueLength: queue.queue.length,
    filter: queue.filter || 'off',
  };
}

// Set the audio filter; restarts the current track from the beginning with
// the filter applied (filters need re-encoding — see musicFilters.js).
function applyFilter(guildId, filter) {
  const queue = queues.get(guildId);
  if (!queue || !queue.playing) return false;
  queue.filter = filter;
  const current = queue.playing;
  queue.queue.unshift(current);
  queue.player.stop(); // Idle -> playNext() replays it, now filtered.
  return true;
}

function skip(guildId) {
  const queue = queues.get(guildId);
  if (!queue || !queue.playing) return false;
  queue.player.stop();
  return true;
}

function stop(guildId) {
  const queue = queues.get(guildId);
  if (!queue) return false;
  queue.queue = [];
  queue.player.stop();
  destroyQueue(guildId);
  return true;
}

function pause(guildId) {
  const queue = queues.get(guildId);
  if (!queue || !queue.playing) return false;
  // L-24: record when the pause started so resume can shift
  // playingStartedAt forward by the paused duration. A second pause
  // while already paused does not reset the clock.
  if (queue.pausedAt == null) queue.pausedAt = Date.now();
  return queue.player.pause();
}

function resume(guildId) {
  const queue = queues.get(guildId);
  if (!queue || !queue.playing) return false;
  if (queue.pausedAt != null) {
    if (queue.playingStartedAt) queue.playingStartedAt += Date.now() - queue.pausedAt;
    queue.pausedAt = null;
  }
  return queue.player.unpause();
}

function destroyQueue(guildId) {
  const queue = queues.get(guildId);
  if (!queue) return;
  clearIdleTimer(queue);
  try { queue.player.stop(); } catch {}
  try { queue.connection.destroy(); } catch {}
  queues.delete(guildId);
}

function clearQueue(guildId) {
  const queue = queues.get(guildId);
  if (!queue) return 0;
  const cleared = queue.queue.length;
  queue.queue = [];
  return cleared;
}

module.exports = { getQueue, addTrack, joinVoice, skip, stop, pause, resume, destroyQueue, getNowPlaying, applyFilter, clearQueue, ensureJoined, createQueue };
