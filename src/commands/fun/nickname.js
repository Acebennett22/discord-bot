const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { NICK_ADJ, NICK_NOUN, pick } = require('../../utils/funContent');
const { revealReply } = require('../../utils/animate');
const { ephemeralReplies } = require('../../utils/ephemeral');
module.exports = {
  data: new SlashCommandBuilder().setName('nickname').setDescription('Give a member a random funny nickname.')
    .addUserOption((o) => o.setName('user').setDescription('Who to rename').setRequired(true))
    .addBooleanOption((o) => o.setName('apply').setDescription('Actually set it (needs Manage Nicknames; default just suggests)')),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const target = interaction.options.getUser('user');
    const name = `${pick(NICK_ADJ)} ${pick(NICK_NOUN)}`;
    if (!interaction.options.getBoolean('apply')) {
      return revealReply(interaction, { intro: { title: '🎡 Spinning the name wheel…', text: '🏷️ ▰▰▰▰▱▱▱▱▱▱' }, embed: infoEmbed('🏷️ Nickname suggestion', `${target} shall henceforth be known as **${name}**!`), gif: 'spin' });
    }
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageNicknames)) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('No permission', 'You need Manage Nicknames to apply a nickname.')] });
    }
    const member = await interaction.guild.members.fetch(target.id).catch(() => null);
    if (!member) return interaction.reply({ ephemeral, embeds: [errorEmbed('Not found', 'That user is not in this server.')] });
    try {
      await member.setNickname(name, `Random nickname by ${interaction.user.tag}`);
    } catch {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('Could not rename', 'I cannot rename that member (role hierarchy or missing permission).')] });
    }
    return revealReply(interaction, { intro: { title: '🎡 Spinning the name wheel…', text: '🏷️ ▰▰▰▰▱▱▱▱▱▱' }, embed: infoEmbed('🏷️ Renamed!', `${target} is now **${name}**!`), gif: 'clap' });
  },
};
