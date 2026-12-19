const { SlashCommandBuilder } = require('discord.js');
const { requireOwner } = require('../../utils/ownerCheck');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { ephemeralReplies } = require('../../utils/ephemeral');
const config = require('../../utils/config');

// Output sanitizing (2.2.29): eval is owner-only, but its output lands in
// a Discord channel — redact every secret-looking config value (token,
// passwords, API keys, client secret…) and anything shaped like a
// Discord bot token before posting, so an eval that dumps config or
// process state can never leak credentials into chat history.
function secretValues() {
  const values = new Set();
  const walk = (obj, keyHint) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [key, value] of Object.entries(obj)) {
      if (typeof value === 'string' && value.length >= 8
        && /token|secret|password|passwd|api[_-]?key|private|credential/i.test(key)) {
        values.add(value);
      } else if (value && typeof value === 'object') {
        walk(value, key);
      }
    }
  };
  walk(config);
  if (config.token) values.add(String(config.token));
  return [...values].sort((a, b) => b.length - a.length);
}

function clean(text) {
  let out = String(text);
  for (const secret of secretValues()) {
    out = out.split(secret).join('[redacted]');
  }
  // Discord bot-token shape: three base64url segments.
  out = out.replace(/[\w-]{24,}\.[\w-]{6}\.[\w-]{27,}/g, '[redacted]');
  return out.replace(/`/g, '`\u200b').slice(0, 1900);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('eval')
    .setDescription('Owner only: evaluate a JavaScript snippet. DANGEROUS — owner only for a reason.')
    .addStringOption((o) => o.setName('code').setDescription('JavaScript to evaluate').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireOwner(interaction))) return;
    const code = interaction.options.getString('code');
    await interaction.deferReply({ ephemeral });
    try {
      // eslint-disable-next-line no-eval
      let result = eval(code);
      if (result instanceof Promise) result = await result;
      const output = typeof result === 'string' ? result : require('util').inspect(result, { depth: 1 });
      await interaction.editReply({ embeds: [infoEmbed('Eval result', `\`\`\`js\n${clean(output) || '(no output)'}\n\`\`\``)] });
    } catch (err) {
      await interaction.editReply({ embeds: [errorEmbed('Eval error', `\`\`\`js\n${clean(err.message || err)}\n\`\`\``)] });
    }
  },
};
