// Bot-log announcements (2.2.21): shard launch/finish + command reload
// embeds on startup, and an owner ping on every error-level log entry.
// Both go ONLY to the single channel set in config.botLogChannelId —
// unset means nothing is posted anywhere.
const { EmbedBuilder } = require('discord.js');
const config = require('./config');

let clientRef = null;

async function logChannel() {
  const id = config.botLogChannelId;
  if (!id || !clientRef) return null;
  const channel = clientRef.channels.cache.get(id)
    || await clientRef.channels.fetch(id).catch(() => null);
  return channel?.isTextBased() ? channel : null;
}

async function announceStartup(client) {
  clientRef = client;
  const channel = await logChannel();
  if (!channel) return;
  const shardId = client.shard?.ids?.[0] ?? 0;
  const shardCount = client.shard?.count ?? 1;
  const commandCount = client.commands?.size ?? 0;
  const shardEmbed = (title, desc, state) => new EmbedBuilder()
    .setTitle(`🆙 • ${title}`)
    .setDescription(desc)
    .addFields(
      { name: '🆔 | ID', value: `${shardId + 1}/${shardCount}`, inline: true },
      { name: '📄 | State', value: state, inline: true },
    )
    .setColor(0x5865f2);
  const messages = [
    { embeds: [shardEmbed('Launching shard', 'A shard has just been launched', 'Starting up...')] },
    { content: 'Started refreshing application (/) commands.' },
    { embeds: [shardEmbed('Finishing shard', 'A shard just finished', 'Ready')] },
    { content: `Successfully reloaded ${commandCount} application (/) commands.` },
  ];
  for (const msg of messages) await channel.send(msg).catch(() => {});
}

// Called by errorLogger for every error-level entry.
async function notifyError(entry) {
  const channel = await logChannel();
  if (!channel) return;
  const embed = new EmbedBuilder()
    .setTitle('🚨 Bot error')
    .setDescription(String(entry.message || 'Unknown error').slice(0, 2000))
    .setColor(0xed4245)
    .setTimestamp(new Date(entry.created_at || Date.now()));
  if (entry.command_name) embed.addFields({ name: 'Command', value: `/${entry.command_name}`, inline: true });
  if (entry.guild_id) embed.addFields({ name: 'Server ID', value: String(entry.guild_id), inline: true });
  await channel.send({
    content: config.ownerId ? `<@${config.ownerId}>` : undefined,
    embeds: [embed],
    allowedMentions: config.ownerId ? { users: [config.ownerId] } : { parse: [] },
  }).catch(() => {});
}

// Guild join/leave log (2.2.29): server name/id/owner/member count to the
// same single botLogChannelId channel. Unset = nothing posted.
function setBotLogClient(client) {
  clientRef = client;
}

async function announceGuildChange(guild, joined, note) {
  const channel = await logChannel();
  if (!channel || !guild) return;
  const embed = new EmbedBuilder()
    .setTitle(joined ? '➕ Joined server' : '➖ Left server')
    .setDescription(note || (joined ? 'The bot was added to a server.' : 'The bot was removed from (or left) a server.'))
    .addFields(
      { name: 'Server', value: `${guild.name || 'unknown'}`, inline: true },
      { name: 'Server ID', value: String(guild.id), inline: true },
      { name: 'Owner', value: guild.ownerId ? `<@${guild.ownerId}> (${guild.ownerId})` : 'unknown', inline: true },
      { name: 'Members', value: String(guild.memberCount ?? 'unknown'), inline: true },
    )
    .setColor(joined ? 0x57f287 : 0xed4245)
    .setTimestamp(new Date());
  if (guild.iconURL?.()) embed.setThumbnail(guild.iconURL());
  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
}

module.exports = { announceStartup, notifyError, setBotLogClient, announceGuildChange };
