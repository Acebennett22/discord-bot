// Temp VC Edit button + modal (2.1.6): when a temp channel is created,
// handleVoiceState posts a control message in its chat with an Edit
// button. Tapping it opens a modal prefilled with the channel's current
// name and user limit; submitting renames the channel and sets the
// limit. Only the channel's current owner can use it — ownership is
// read from the live temp_channels row both times, so a /tempvc claim
// transfers the button too. Non-owners get an ephemeral denial.
const { Events, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
const { isBlacklisted } = require('../utils/blacklist');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { isTempChannel } = require('../utils/tempvc');
const errorLogger = require('../utils/errorLogger');
const { ephemeralReplies } = require('../utils/ephemeral');

const BUTTON_PREFIX = 'tempvc_edit:';
const MODAL_PREFIX = 'tempvc_edit_modal:';
const PERMS_ERROR = 'I might be missing the Manage Channels permission for temp voice channels.';

async function fetchTempChannel(interaction, channelId) {
  const channel = interaction.guild.channels.cache.get(channelId)
    || await interaction.guild.channels.fetch(channelId).catch(() => null);
  return channel || null;
}

// Read the live owner row: null when the channel is gone or is not a
// temp channel. The caller turns that into the right ephemeral error.
async function checkOwner(interaction, channelId) {
  const temp = await isTempChannel(interaction.guildId, channelId);
  if (!temp) return { ok: false, reason: 'not-temp' };
  if (temp.owner_id !== interaction.user.id) return { ok: false, reason: 'not-owner' };
  return { ok: true, temp };
}

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (await isBlacklisted(interaction.user?.id, interaction.guildId)) return;
    // --- Edit button ---
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (interaction.isButton() && interaction.customId.startsWith(BUTTON_PREFIX)) {
      if (interaction.user.bot) return;
      const channelId = interaction.customId.slice(BUTTON_PREFIX.length);
      if (!channelId) return;
      try {
        const owner = await checkOwner(interaction, channelId);
        if (!owner.ok) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Not your channel', owner.reason === 'not-temp' ? 'That is not a temp voice channel.' : 'Only the channel owner can edit it. Use /tempvc claim if the owner left.')] });
        }
        const channel = await fetchTempChannel(interaction, channelId);
        if (!channel) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Channel gone', 'That temp channel no longer exists.')] });
        }
        const modal = new ModalBuilder()
          .setCustomId(`${MODAL_PREFIX}${channelId}`)
          .setTitle('Edit temp channel');
        const nameInput = new TextInputBuilder()
          .setCustomId('name')
          .setLabel('Channel name')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(100)
          .setValue(channel.name);
        const limitInput = new TextInputBuilder()
          .setCustomId('limit')
          .setLabel('User limit (0 = unlimited)')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(2)
          .setPlaceholder('0 = unlimited')
          .setValue(String(channel.userLimit ?? 0));
        modal.addComponents(
          new ActionRowBuilder().addComponents(nameInput),
          new ActionRowBuilder().addComponents(limitInput),
        );
        await interaction.showModal(modal);
      } catch (err) {
        await errorLogger.log({ level: 'error', guildId: interaction.guildId, commandName: 'tempvc-edit-button', message: `Temp VC Edit button failed: ${err?.message || err}`, stack: err?.stack }).catch(() => {});
        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({ ephemeral, embeds: [errorEmbed('Could not do that', PERMS_ERROR)] }).catch(() => {});
        }
      }
      return;
    }

    // --- Edit modal submit ---
    if (interaction.isModalSubmit() && interaction.customId.startsWith(MODAL_PREFIX)) {
      if (interaction.user.bot) return;
      const channelId = interaction.customId.slice(MODAL_PREFIX.length);
      if (!channelId) return;
      try {
        const owner = await checkOwner(interaction, channelId);
        if (!owner.ok) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Not your channel', owner.reason === 'not-temp' ? 'That is not a temp voice channel.' : 'Only the channel owner can edit it. Use /tempvc claim if the owner left.')] });
        }
        const channel = await fetchTempChannel(interaction, channelId);
        if (!channel) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Channel gone', 'That temp channel no longer exists.')] });
        }
        const name = interaction.fields.getTextInputValue('name').trim();
        if (!name) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Bad name', 'Give the channel a name.')] });
        }
        const limitRaw = interaction.fields.getTextInputValue('limit').trim();
        if (!/^\d+$/.test(limitRaw)) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Bad limit', 'User limit must be a whole number from 0 to 99 (0 = unlimited).')] });
        }
        const limit = Number.parseInt(limitRaw, 10);
        if (limit < 0 || limit > 99) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Bad limit', 'User limit must be a whole number from 0 to 99 (0 = unlimited).')] });
        }
        try {
          await channel.setName(name);
          await channel.setUserLimit(limit);
        } catch {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Could not do that', PERMS_ERROR)] });
        }
        return interaction.reply({ ephemeral, embeds: [successEmbed('Channel updated', `Renamed to **${name}** with a user limit of **${limit === 0 ? 'unlimited' : limit}**.`)] });
      } catch (err) {
        await errorLogger.log({ level: 'error', guildId: interaction.guildId, commandName: 'tempvc-edit-modal', message: `Temp VC Edit modal failed: ${err?.message || err}`, stack: err?.stack }).catch(() => {});
        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({ ephemeral, embeds: [errorEmbed('Could not do that', PERMS_ERROR)] }).catch(() => {});
        }
      }
    }
  },
};
