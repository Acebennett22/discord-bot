// Animation flair for PixxieBot-inspired commands (2.2.13+): nekos.best
// GIFs mapped per command, plus rate-limit-safe text animation via message
// edits (max 3 edits, ~1s apart). Every path falls back to a plain static
// embed — a failed GIF fetch or edit never breaks the command.
const { infoEmbed } = require('./embeds');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_EDITS = 3;
const FRAME_MS = 1000;

// Animated GIF from free no-key nekos.best; null on any failure.
async function fetchGif(category) {
  if (!category) return null;
  try {
    const res = await fetch(`https://nekos.best/api/v2/${category}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    return (await res.json())?.results?.[0]?.url || null;
  } catch { return null; }
}

// ▰▰▰▱▱ style bar for HP / progress / warmth.
function progressBar(value, max = 100, width = 10) {
  const frac = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const filled = Math.round(frac * width);
  return '▰'.repeat(filled) + '▱'.repeat(width - filled);
}

// Reply with frames[0], then edit through the rest (~1s apart, max 3 edits).
// frames: array of payloads ({ embeds: [...] }) or embed builders.
async function animateReply(interaction, frames, { delay = FRAME_MS, content, allowedMentions } = {}) {
  const payloads = frames.slice(0, MAX_EDITS + 1)
    .map((f) => (f && f.embeds ? f : { embeds: [f] }));
  // Defer first so slow GIF fetches before this call can't expire the token.
  if (!interaction.deferred && !interaction.replied) await interaction.deferReply().catch(() => {});
  await interaction.editReply({ ...payloads[0], ...(content ? { content } : {}), ...(allowedMentions ? { allowedMentions } : {}) });
  for (const payload of payloads.slice(1)) {
    await sleep(delay);
    try { await interaction.editReply(payload); } catch { break; }
  }
}

// Same, for a message we already sent (channel announcements, game hints).
async function animateMessage(message, frames, { delay = FRAME_MS } = {}) {
  if (!message) return;
  const payloads = frames.slice(0, MAX_EDITS)
    .map((f) => (f && f.embeds ? f : { embeds: [f] }));
  for (const payload of payloads) {
    await sleep(delay);
    try { await message.edit(payload); } catch { break; }
  }
}

// One intro frame ("🔥 Roasting… ▰▰▱▱▱") then reveal the final embed with a
// GIF attached when the category fetch succeeds. GIF fetch runs while the
// intro is on screen, so the animation hides the network wait.
async function revealReply(interaction, { intro, embed, gif, color } = {}) {
  const gifPromise = fetchGif(gif);
  const introEmbed = infoEmbed(intro?.title || '✨', intro?.text || '…');
  if (color) introEmbed.setColor(color);
  if (interaction.deferred || interaction.replied) await interaction.editReply({ embeds: [introEmbed] });
  else await interaction.reply({ embeds: [introEmbed] });
  const [url] = await Promise.all([gifPromise, sleep(900)]);
  if (url) embed.setImage(url);
  try { await interaction.editReply({ embeds: [embed] }); } catch { /* reply stands */ }
}

module.exports = { fetchGif, progressBar, animateReply, animateMessage, revealReply, sleep };
