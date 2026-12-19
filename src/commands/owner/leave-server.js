const { SlashCommandBuilder } = require('discord.js');
const { requireOwner } = require('../../utils/ownerCheck');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { validId } = require('../../utils/blacklist');
const { ephemeralReplies } = require('../../utils/ephemeral');

// Emergency leave (2.2.29): pull the bot out of a server by ID, from any
// other server. Does not blacklist — use /owner blacklist-add for that.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('leave-server')
    .setDescription('Owner only: make the bot leave a server by ID.')
    .addStringOption((o) => o.setName('guild_id').setDescription('Discord server ID to leave').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireOwner(interaction))) return;
    const guildId = interaction.options.getString('guild_id').trim();
    if (!validId(guildId)) return interaction.reply({ ephemeral, embeds: [errorEmbed('Invalid ID', 'Enter a valid Discord server ID (17–20 digits).')] });
    let guild = interaction.client.guilds.cache.get(guildId);
    if (!guild && interaction.client.shard) {
      // Another shard may own it — ask the fleet before giving up.
      const found = await interaction.client.shard.broadcastEval(
        (c, { id }) => { const g = c.guilds.cache.get(id); return g ? { name: g.name } : null; },
        { context: { id: guildId } },
      ).catch(() => []);
      const hit = found.find(Boolean);
      if (hit) {
        await interaction.reply({ ephemeral, embeds: [successEmbed('Leaving server', `Leaving **${hit.name}** (\`${guildId}\`) on its shard now. Not blacklisted — it can re-add the bot.`)] });
        await interaction.client.shard.broadcastEval(
          (c, { id }) => { const g = c.guilds.cache.get(id); return g ? g.leave().then(() => true).catch(() => false) : false; },
          { context: { id: guildId } },
        ).catch(() => {});
        return;
      }
    }
    if (!guild) return interaction.reply({ ephemeral, embeds: [errorEmbed('Not in that server', `The bot is not in server \`${guildId}\` (or that ID is not a server).`)] });
    const name = guild.name;
    await interaction.reply({ ephemeral, embeds: [successEmbed('Leaving server', `Leaving **${name}** (\`${guildId}\`) now. Not blacklisted — it can re-add the bot.`)] });
    await guild.leave().catch(() => {});
  },
};
