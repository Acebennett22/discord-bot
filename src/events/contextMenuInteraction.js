// "Bookmark message" context-menu command — the slash-command handler in
// interactionCreate.js only routes chat-input commands, so context menu
// commands are routed here.
const { Events } = require('discord.js');
const { errorEmbed } = require('../utils/embeds');
const errorLogger = require('../utils/errorLogger');
const { describeError } = require('../utils/describeError');
const { ephemeralReplies } = require('../utils/ephemeral');
const { isOwner } = require('../utils/ownerCheck');
const { isGuildBlacklisted, isUserBlacklisted } = require('../utils/blacklist');
const { isCommandEnabled } = require('../utils/featureToggles');
const db = require('../utils/database');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction, client) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.isMessageContextMenuCommand()) return;
    // Blacklists (2.2.29) cover context-menu commands too; owner exempt.
    if (!isOwner(interaction.user.id) && (await isUserBlacklisted(interaction.user.id) || await isGuildBlacklisted(interaction.guildId))) return;
    const command = client.commands.get(interaction.commandName);
    if (!command) return;
    // Command/feature toggles (2.2.36): context-menu commands used to skip
    // this check entirely, so disabling Bookmark/Translate message (per
    // guild or globally, or via the bookmarks/translate feature) in the
    // dashboard did nothing. Owner bypass mirrors interactionCreate.
    if (!isOwner(interaction.user.id)) {
      const toggle = await isCommandEnabled(interaction.commandName, interaction.guildId);
      if (!toggle.enabled) {
        const why = toggle.reason === 'feature'
          ? `The **${toggle.feature}** feature is disabled${interaction.guildId ? ' in this server' : ''}.`
          : 'This command is disabled.';
        await interaction.reply({ ephemeral, embeds: [errorEmbed('Disabled', why)] }).catch(() => {});
        await db.logCommand({
          guildId: interaction.guildId,
          userId: interaction.user?.id ?? 'unknown',
          username: interaction.user?.tag,
          commandName: interaction.commandName,
          channelId: interaction.channelId,
          success: false,
          errorMessage: `Disabled (${toggle.reason || 'disabled'})`,
        }).catch(() => {});
        return;
      }
    }
    try {
      await command.execute(interaction);
    } catch (err) {
      await errorLogger.log({ level: 'error', guildId: interaction.guildId, commandName: interaction.commandName, userId: interaction.user.id, message: `/${interaction.commandName} failed: ${describeError(err)}`, stack: err.stack, context: { channelId: interaction.channelId, source: 'oracle-raven' } });
      const payload = { ephemeral, embeds: [errorEmbed('Command error', 'Something went wrong running that command.')] };
      if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
      else await interaction.reply(payload).catch(() => {});
    }
  },
};
