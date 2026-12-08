const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { xpForLevel, levelForXp } = require('../../utils/leveling');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setlevel')
    .setDescription('Admin only: set a user\'s level or XP.')
    .addUserOption((o) => o.setName('user').setDescription('User to set').setRequired(true))
    .addIntegerOption((o) => o.setName('level').setDescription('Level to set').setMinValue(0))
    .addIntegerOption((o) => o.setName('xp').setDescription('Total XP to set').setMinValue(0))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Leveling needs MySQL.')] });
    const user = interaction.options.getUser('user');
    const level = interaction.options.getInteger('level');
    const xpOpt = interaction.options.getInteger('xp');
    let xp;
    if (xpOpt != null) xp = xpOpt;
    else if (level != null) xp = xpForLevel(level);
    else return interaction.reply({ephemeral, embeds: [errorEmbed('Nothing to set', 'Give a level or an XP amount.')] });
    // L-22: never write a non-finite XP value. A negative level used to
    // make xpForLevel return NaN, the INSERT then failed (or stored
    // garbage), db.query() swallowed it, and the command still replied
    // success. setMinValue(0) blocks negatives at the Discord layer; this
    // is the belt-and-braces check for anything that gets past it.
    if (!Number.isFinite(xp) || xp < 0) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Invalid value', 'Level and XP must be 0 or more.')] });
    }
    const finalLevel = levelForXp(xp);
    const result = await db.query(
      'INSERT INTO user_levels (user_id, guild_id, xp, level) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE xp = VALUES(xp), level = VALUES(level)',
      [user.id, interaction.guildId, xp, finalLevel],
    );
    // L-22: db.query() returns null on failure — do not claim success when
    // the write did not happen.
    if (!result) return interaction.reply({ephemeral, embeds: [errorEmbed('Level not set', 'The database write failed — nothing was changed. Try again once the database is back.')] });
    return interaction.reply({ephemeral,  embeds: [successEmbed('Level set', `**${user.tag}** is now level **${finalLevel}** with **${xp}** XP.`)] });
  },
};
