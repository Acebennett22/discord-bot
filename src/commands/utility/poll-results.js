const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js');
const { errorEmbed, infoEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const polls = require('../../utils/polls');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('poll-results')
    .setDescription('Show the results of a poll (with a bar chart), live or ended.')
    .addStringOption((o) => o.setName('message').setDescription('Poll message ID or link').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Polls need MySQL.')] });
    const ref = interaction.options.getString('message');
    const link = /discord\.com\/channels\/\d+\/\d+\/(\d+)/.exec(ref || '');
    const messageId = link ? link[1] : (ref || '').trim();
    if (!/^\d{17,20}$/.test(messageId)) return interaction.reply({ephemeral, embeds: [errorEmbed('Bad reference', 'Give a poll message ID or a full Discord message link.')] });
    const poll = await polls.getPollByMessage(messageId);
    if (!poll || poll.guild_id !== interaction.guildId) return interaction.reply({ephemeral, embeds: [errorEmbed('Not found', 'No poll with that message ID in this server.')] });
    const counts = polls.tallyVotes(poll.votes, poll.options.length);
    const embed = polls.pollEmbed(poll, counts, !!poll.buttons);
    const chart = polls.generatePollChart(poll, counts);
    const files = chart ? [new AttachmentBuilder(chart, { name: 'poll-results.png' })] : [];
    if (chart) embed.setImage('attachment://poll-results.png');
    return interaction.reply({ephemeral, embeds: [embed], files });
  },
};
