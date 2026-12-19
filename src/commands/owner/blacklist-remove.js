const { SlashCommandBuilder } = require('discord.js');
const { requireOwner } = require('../../utils/ownerCheck');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { removeBlacklist } = require('../../utils/blacklist');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('blacklist-remove')
    .setDescription('Owner only: remove a server or user from the blacklist.')
    .addStringOption((o) => o.setName('type').setDescription('Server or user').setRequired(true)
      .addChoices({ name: 'Server', value: 'server' }, { name: 'User', value: 'user' }))
    .addStringOption((o) => o.setName('id').setDescription('Discord server/user ID').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireOwner(interaction))) return;
    const type = interaction.options.getString('type');
    const id = interaction.options.getString('id').trim();
    const result = await removeBlacklist(type, id);
    if (!result.ok) return interaction.reply({ ephemeral, embeds: [errorEmbed('Blacklist failed', result.error)] });
    return interaction.reply({
      ephemeral,
      embeds: [successEmbed('Blacklist updated', result.removed
        ? `${type === 'server' ? 'Server' : 'User'} \`${id}\` removed from the blacklist.`
        : `${type === 'server' ? 'Server' : 'User'} \`${id}\` was not on the blacklist.`)],
    });
  },
};
