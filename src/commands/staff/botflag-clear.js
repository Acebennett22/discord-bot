const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const staff = require('../../utils/staff');
const { clearFlag, getFlag } = require('../../utils/botTracker');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('botflag-clear')
    .setDescription('Staff only: clear a bot flag (marks it reviewed, records who cleared it).')
    .addUserOption((o) => o.setName('user').setDescription('The account whose flag to clear').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await staff.isStaff(interaction.user.id))) return interaction.reply({ephemeral, embeds: [errorEmbed('Staff only', 'This command is for the bot owner and approved staff.')] });
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Bot flags are stored in MySQL (bot_flags).')] });
    const target = interaction.options.getUser('user');
    const flag = await getFlag(interaction.guildId, target.id);
    if (!flag || flag.status !== 'open') return interaction.reply({ephemeral, embeds: [errorEmbed('No open flag', `<@${target.id}> has no open bot flag to clear.`)] });
    const cleared = await clearFlag(interaction.guildId, target.id, interaction.user.id);
    if (!cleared) return interaction.reply({ephemeral, embeds: [errorEmbed('Clear failed', 'The flag could not be cleared — try again.')] });
    return interaction.reply({ephemeral, embeds: [successEmbed('Flag cleared', `<@${target.id}>'s bot flag (score ${flag.score}/100) has been cleared by <@${interaction.user.id}>. It stays in the database as reviewed — it is not deleted.`)] });
  },
};
