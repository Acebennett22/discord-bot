// /poll-edit (2.0.1): change a poll's question and/or option texts.
// Options are matched by position — option 1 replaces option 1, and so
// on. Only the fields provided change; everything else stays. A brand-new
// option can be appended (only at the end, and only while the poll has
// fewer than 5 options); the option list can never shrink or exceed 5.
// Votes are keyed by option index, so renaming options keeps existing
// votes valid — votes are never cleared by an edit. The poll kind is
// always re-evaluated from the final options (2.0.2, via the shared
// desiredPollButtons rule): a button poll that gains a timestamp becomes a
// reaction poll (buttons removed, number reactions added), and a reaction
// poll that loses all timestamps becomes a button poll (reactions removed,
// buttons attached) — including a pre-2.0.1 button poll with timestamps,
// which switches on any edit. Only the poll creator or a member with
// Manage Messages may use it.
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const db = require('../../utils/database');
const { errorEmbed, successEmbed } = require('../../utils/embeds');
const { desiredPollButtons, renderPollMessage } = require('../../utils/polls');
const { resolveManagedPoll } = require('../../utils/pollManage');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('poll-edit')
    .setDescription('Change a poll\'s question and/or option texts (votes are kept).')
    .addStringOption((o) => o.setName('message').setDescription('Poll message ID or link').setRequired(true))
    .addStringOption((o) => o.setName('question').setDescription('New question text').setMaxLength(256))
    .addStringOption((o) => o.setName('option1').setDescription('New text for option 1').setMaxLength(100))
    .addStringOption((o) => o.setName('option2').setDescription('New text for option 2').setMaxLength(100))
    .addStringOption((o) => o.setName('option3').setDescription('New text for option 3').setMaxLength(100))
    .addStringOption((o) => o.setName('option4').setDescription('New text for option 4').setMaxLength(100))
    .addStringOption((o) => o.setName('option5').setDescription('New text for option 5').setMaxLength(100))
    .setDMPermission(false),
  async execute(interaction) {
    if (!interaction.guild) return interaction.reply({ embeds: [errorEmbed('Server only', 'Polls only work in a server.')], flags: MessageFlags.Ephemeral });
    if (!db.isEnabled()) return interaction.reply({ embeds: [errorEmbed('Database offline', 'The database is not connected right now.')], flags: MessageFlags.Ephemeral });
    const { poll, error } = await resolveManagedPoll(interaction);
    if (error) return interaction.reply({ embeds: [error], flags: MessageFlags.Ephemeral });
    if (poll.ended) return interaction.reply({ embeds: [errorEmbed('Poll ended', 'Ended polls can\'t be edited — the results are final.')], flags: MessageFlags.Ephemeral });

    const newQuestion = interaction.options.getString('question')?.trim();
    const newOptions = [...poll.options];
    const changed = [];
    // Walk option1..option5 in order: replace an existing position, append
    // at the end, or refuse a gap (e.g. option 4 on a 2-option poll).
    for (let i = 1; i <= 5; i++) {
      const text = interaction.options.getString(`option${i}`)?.trim();
      if (!text) continue;
      if (i - 1 < newOptions.length) {
        if (newOptions[i - 1] !== text) { newOptions[i - 1] = text; changed.push(`option ${i}`); }
      } else if (i - 1 === newOptions.length) {
        if (newOptions.length >= 5) return interaction.reply({ embeds: [errorEmbed('Too many options', 'A poll can have at most 5 options.')], flags: MessageFlags.Ephemeral });
        newOptions.push(text);
        changed.push(`option ${i} (new)`);
      } else {
        return interaction.reply({ embeds: [errorEmbed('Gap in options', `Option ${i} doesn't exist yet — add option ${newOptions.length + 1} first.`)], flags: MessageFlags.Ephemeral });
      }
    }
    if (newQuestion && newQuestion !== poll.question) changed.push('the question');
    if (!changed.length) return interaction.reply({ embeds: [errorEmbed('Nothing to change', 'Give a new question or option text to edit the poll.')], flags: MessageFlags.Ephemeral });

    // Votes are keyed by option index, so they stay valid through a rename
    // — the UPDATE touches only question, options, and the buttons flag.
    // The kind is always re-evaluated from the final options (2.0.2),
    // not only when the edit itself adds or removes a timestamp.
    const newButtons = desiredPollButtons(newOptions);
    const kindChanged = newButtons !== !!poll.buttons;
    const updated = { ...poll, question: newQuestion || poll.question, options: newOptions, buttons: newButtons };
    await db.query(
      'UPDATE polls SET question = ?, options = ?, buttons = ? WHERE id = ?',
      [updated.question, JSON.stringify(newOptions), newButtons ? 1 : 0, poll.id],
    );
    const rendered = await renderPollMessage(interaction.client, updated);
    const summary = `Updated ${changed.join(', ')} on **${updated.question}**.${kindChanged ? (newButtons ? ' The poll now votes by buttons (no timestamps left in the options).' : ' The poll now votes by reactions (an option uses timestamp markdown).') : ''}`;
    if (!rendered) {
      return interaction.reply({ embeds: [successEmbed('Poll edited', `${summary}\n\n⚠️ The edit was saved, but I couldn't update the poll message itself — it may have been deleted.` )], flags: MessageFlags.Ephemeral });
    }
    return interaction.reply({ embeds: [successEmbed('Poll edited', summary)], flags: MessageFlags.Ephemeral });
  },
};
