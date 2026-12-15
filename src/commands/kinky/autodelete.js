// /kinky autodelete — admin setting: delete /kinky replies after N minutes.
// 0 = never delete (default). ManageGuild only.
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, infoEmbed, errorEmbed } = require('../../utils/embeds');
const { getGuildSettings, setGuildSettings } = require('../../utils/guildSettings');
const { MAX_MINUTES } = require('../../utils/nsfwAutoDelete');
module.exports = {
  data: new SlashCommandBuilder().setName('autodelete')
    .setDescription('Auto-delete /kinky replies after N minutes (0 = never). Admin only.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addIntegerOption((o) => o.setName('minutes')
      .setDescription('Minutes before /kinky replies delete themselves (0 = never)')
      .setMinValue(0).setMaxValue(MAX_MINUTES)),
  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ ephemeral: true, embeds: [errorEmbed('No permission', 'You need Manage Server to change the NSFW auto-delete setting.')] });
    }
    const minutes = interaction.options.getInteger('minutes');
    if (minutes === null) {
      const settings = await getGuildSettings(interaction.guildId);
      const current = Math.floor(Number(settings.nsfwDeleteMinutes) || 0);
      return interaction.reply({ ephemeral: true, embeds: [infoEmbed('🔞 NSFW auto-delete', current > 0
        ? `/kinky replies delete themselves after **${current} minute${current === 1 ? '' : 's'}**. Set \`minutes:0\` to turn it off.`
        : 'Off — /kinky replies are never auto-deleted. Set `minutes` to enable.')] });
    }
    const { saved } = await setGuildSettings(interaction.guildId, { nsfwDeleteMinutes: minutes });
    if (!saved) {
      return interaction.reply({ ephemeral: true, embeds: [errorEmbed('Could not save', 'The setting could not be written to the database.')] });
    }
    return interaction.reply({ ephemeral: true, embeds: [successEmbed('🔞 NSFW auto-delete', minutes > 0
      ? `/kinky replies will now delete themselves after **${minutes} minute${minutes === 1 ? '' : 's'}**. (The slash-command invocation itself can't be deleted by the bot — only its reply.)`
      : 'Off — /kinky replies will never be auto-deleted.')] });
  },
};
