const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const apps = require('../../utils/applications');
const { getGuildSettings } = require('../../utils/guildSettings');
const { ephemeralReplies } = require('../../utils/ephemeral');
module.exports = {
  data: new SlashCommandBuilder().setName('application-deny').setDescription('Staff: deny an application by ID.')
    .addIntegerOption((o) => o.setName('application_id').setDescription('Application ID').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason sent to the applicant'))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const settings = await getGuildSettings(interaction.guildId);
    if (!apps.isReviewer(interaction.member, settings)) return interaction.reply({ephemeral, embeds: [errorEmbed('No permission', 'Only admins or the application reviewer role can review applications.')] });
    const app = await apps.getApplication(interaction.options.getInteger('application_id'), interaction.guildId);
    if (!app) return interaction.reply({ephemeral, embeds: [errorEmbed('Not found', 'No application with that ID in this server.')] });
    const form = await apps.getForm(app.form_id, interaction.guildId);
    const result = await apps.reviewApplication(interaction.guild, form, app, 'denied', interaction.user, interaction.options.getString('reason'));
    if (!result.ok) return interaction.reply({ephemeral, embeds: [errorEmbed('Already reviewed', result.error)] });
    return interaction.reply({ephemeral,  embeds: [successEmbed('Application denied', `Application #${app.id} (<@${app.user_id}>) for **${form.name}** was denied. The applicant was DM'd.`)] });
  },
};
