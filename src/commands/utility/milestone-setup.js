const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { saveMilestoneSettings, getMilestoneSettings } = require('../../utils/milestones');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('milestone-setup')
    .setDescription('Admin only: set the channel for member-milestone celebrations.')
    .addChannelOption((o) => o.setName('channel').setDescription('Channel for milestone announcements').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Milestones need MySQL.')] });
    const channel = interaction.options.getChannel('channel');
    await saveMilestoneSettings(interaction.guildId, { channelId: channel.id, enabled: true });
    return interaction.reply({ephemeral, embeds: [successEmbed('Milestones set up', `🎉 Member milestones (100, 250, 500, 1000…) will be celebrated in <#${channel.id}>. The member who triggers one earns 100 coins.`)] });
  },
};
