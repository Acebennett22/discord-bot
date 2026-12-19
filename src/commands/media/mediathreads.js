const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed, infoEmbed } = require('../../utils/embeds');
const { setGuildSettings, getGuildSettings } = require('../../utils/guildSettings');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('mediathreads')
    .setDescription('Admin only: manage auto-thread media channels.')
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('add').setDescription('Add a channel where media posts get auto-threads.')
      .addChannelOption((o) => o.setName('channel').setDescription('Media channel').setRequired(true)))
    .addSubcommand((s) => s.setName('remove').setDescription('Remove a channel from auto-threads.')
      .addChannelOption((o) => o.setName('channel').setDescription('Media channel').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('List the media auto-thread channels.'))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    // 2.2.29: default_member_permissions is no longer deployed (owner
    // override visibility) — enforce Administrator here instead. The owner
    // passes via the dispatcher's Administrator memberPermissions.
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Missing permissions', 'You need the **Administrator** permission to use this command.')] });
    }
    const sub = interaction.options.getSubcommand();
    const settings = await getGuildSettings(interaction.guildId);
    const channels = settings.mediaChannels || [];
    if (sub === 'list') {
      if (!channels.length) return interaction.reply({ephemeral, embeds: [infoEmbed('Media auto-threads', 'No media channels configured yet. Use /mediathreads add to add one.')] });
      return interaction.reply({ephemeral, embeds: [infoEmbed('Media auto-threads', channels.map((id) => `<#${id}>`).join('\n'))] });
    }
    const channel = interaction.options.getChannel('channel');
    if (sub === 'add') {
      if (channels.includes(channel.id)) return interaction.reply({ephemeral, embeds: [infoEmbed('Already added', `<#${channel.id}> already has media auto-threads.`)] });
      await setGuildSettings(interaction.guildId, { mediaChannels: [...channels, channel.id] });
      return interaction.reply({ephemeral, embeds: [successEmbed('Media channel added', `🧵 Image/video posts in <#${channel.id}> will now get a discussion thread automatically.`)] });
    }
    // remove
    if (!channels.includes(channel.id)) return interaction.reply({ephemeral, embeds: [errorEmbed('Not a media channel', `<#${channel.id}> isn't in the media auto-thread list.`)] });
    await setGuildSettings(interaction.guildId, { mediaChannels: channels.filter((id) => id !== channel.id) });
    return interaction.reply({ephemeral, embeds: [successEmbed('Media channel removed', `<#${channel.id}> no longer gets auto-threads.`)] });
  },
};
