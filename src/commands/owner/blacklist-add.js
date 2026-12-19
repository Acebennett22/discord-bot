const { SlashCommandBuilder } = require('discord.js');
const { requireOwner } = require('../../utils/ownerCheck');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { addBlacklist } = require('../../utils/blacklist');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('blacklist-add')
    .setDescription('Owner only: blacklist a server (bot leaves + refuses) or a user (no responses).')
    .addStringOption((o) => o.setName('type').setDescription('Blacklist a server or a user').setRequired(true)
      .addChoices({ name: 'Server', value: 'server' }, { name: 'User', value: 'user' }))
    .addStringOption((o) => o.setName('id').setDescription('Discord server/user ID').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Why (shown on the dashboard)').setRequired(false).setMaxLength(500)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireOwner(interaction))) return;
    const type = interaction.options.getString('type');
    const id = interaction.options.getString('id').trim();
    const reason = interaction.options.getString('reason');
    const result = await addBlacklist(type, id, reason, interaction.user.id);
    if (!result.ok) return interaction.reply({ ephemeral, embeds: [errorEmbed('Blacklist failed', result.error)] });
    const guild = type === 'server' ? interaction.client.guilds.cache.get(id) : null;
    await interaction.reply({
      ephemeral,
      embeds: [successEmbed('Blacklisted', type === 'server'
        ? `Server \`${id}\`${guild ? ` (**${guild.name}**)` : ''} is blacklisted.${guild ? ' Leaving it now.' : ' The bot will leave/refuse it on sight.'}${reason ? `\nReason: ${reason}` : ''}`
        : `User \`${id}\` is blacklisted — they get no command responses anywhere.${reason ? `\nReason: ${reason}` : ''}`)],
    });
    // Reply first, then leave — leaving first can kill the reply.
    if (guild) await guild.leave().catch(() => {});
  },
};
