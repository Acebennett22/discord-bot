const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const apps = require('../../utils/applications');
const { ephemeralReplies } = require('../../utils/ephemeral');
module.exports = {
  data: new SlashCommandBuilder().setName('application-close').setDescription('Admin only: close an application form.')
    .addIntegerOption((o) => o.setName('form_id').setDescription('Form ID (see /application list)').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const form = await apps.getForm(interaction.options.getInteger('form_id'), interaction.guildId);
    if (!form) return interaction.reply({ephemeral, embeds: [errorEmbed('Not found', 'No form with that ID in this server.')] });
    await apps.setFormOpen(form.id, interaction.guildId, false);
    return interaction.reply({ephemeral,  embeds: [successEmbed('Form closed', `**${form.name}** is now closed — /application apply will no longer offer it.`)] });
  },
};
