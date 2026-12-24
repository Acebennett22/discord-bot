const { ContextMenuCommandBuilder, ApplicationCommandType } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const bookmarks = require('../../utils/bookmarks');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new ContextMenuCommandBuilder()
    .setName('Bookmark message')
    .setType(ApplicationCommandType.Message)
    // L-27: bookmarks are per-guild (/bookmark list is a guild command),
    // so the context-menu entry is guild-only too.
    .setDMPermission(false),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Bookmarks need MySQL.')] });
    const message = interaction.targetMessage;
    if (!message) return interaction.reply({ephemeral, embeds: [errorEmbed('Not found', 'Could not read that message.')] });
    const id = await bookmarks.addBookmark(interaction.guildId, interaction.user.id, message, null);
    if (!id) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Could not save the bookmark — try again.')] });
    return interaction.reply({ephemeral, embeds: [successEmbed('Bookmarked', `Saved as bookmark **#${id}**. See your list with /tools bookmark list.`)] });
  },
};
