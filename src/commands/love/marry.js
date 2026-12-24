const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { animateReply, revealReply, fetchGif } = require('../../utils/animate');
const { ephemeralReplies } = require('../../utils/ephemeral');

async function currentMarriage(guildId, userId) {
  const rows = await db.query(
    "SELECT * FROM marriages WHERE guild_id = ? AND status = 'married' AND (user_id = ? OR partner_id = ?) LIMIT 1",
    [guildId, userId, userId]).catch(() => []);
  return rows?.[0] || null;
}
module.exports = {
  data: new SlashCommandBuilder().setName('marry').setDescription('Marriage: propose, accept, divorce, status.')
    .addSubcommand((s) => s.setName('propose').setDescription('Propose to a member')
      .addUserOption((o) => o.setName('user').setDescription('Who to propose to').setRequired(true)))
    .addSubcommand((s) => s.setName('accept').setDescription('Accept a pending proposal'))
    .addSubcommand((s) => s.setName('decline').setDescription('Decline a pending proposal'))
    .addSubcommand((s) => s.setName('divorce').setDescription('End your marriage'))
    .addSubcommand((s) => s.setName('status').setDescription('See who someone is married to')
      .addUserOption((o) => o.setName('user').setDescription('Member (default you)')))
    .addSubcommand((s) => s.setName('list').setDescription('List marriages in this server')),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ ephemeral, embeds: [errorEmbed('No database', 'Marriages need MySQL configured.')] });
    const sub = interaction.options.getSubcommand();
    const me = interaction.user.id;
    if (sub === 'propose') {
      const target = interaction.options.getUser('user');
      if (target.id === me || target.bot) return interaction.reply({ ephemeral, embeds: [errorEmbed('Nope', 'Pick another human member.')] });
      if (await currentMarriage(interaction.guildId, me)) return interaction.reply({ ephemeral, embeds: [errorEmbed('Already married', 'Divorce first!')] });
      if (await currentMarriage(interaction.guildId, target.id)) return interaction.reply({ ephemeral, embeds: [errorEmbed('Taken', `${target} is already married.`)] });
      await db.query("DELETE FROM marriages WHERE guild_id = ? AND status = 'pending' AND user_id = ?", [interaction.guildId, me]);
      await db.query("INSERT INTO marriages (guild_id, user_id, partner_id, status) VALUES (?, ?, ?, 'pending')", [interaction.guildId, me, target.id]);
      const proposal = infoEmbed('💍 Proposal!', `${interaction.user} proposed to ${target}! ${target}, use \`/love marry accept\` or \`/love marry decline\`.`).setColor(0xff69b4);
      await interaction.deferReply().catch(() => {}); const gifUrl = await fetchGif('blowkiss');
      if (gifUrl) proposal.setImage(gifUrl);
      return animateReply(interaction, [
        infoEmbed('💗', `${interaction.user} kneels before ${target}…`).setColor(0xff69b4),
        infoEmbed('💖💗💖', '💍 A ring appears…').setColor(0xff69b4),
        proposal,
      ]);
    }
    if (sub === 'accept' || sub === 'decline') {
      const rows = await db.query("SELECT * FROM marriages WHERE guild_id = ? AND status = 'pending' AND partner_id = ? ORDER BY id DESC LIMIT 1", [interaction.guildId, me]).catch(() => []);
      const proposal = rows?.[0];
      if (!proposal) return interaction.reply({ ephemeral, embeds: [errorEmbed('No proposal', 'Nobody has proposed to you.')] });
      if (sub === 'decline') {
        await db.query('DELETE FROM marriages WHERE id = ?', [proposal.id]);
        return revealReply(interaction, { intro: { title: '💔', text: '💗 → 💔' }, embed: infoEmbed('💔 Declined', `${interaction.user} declined <@${proposal.user_id}>'s proposal.`), gif: 'cry' });
      }
      if (await currentMarriage(interaction.guildId, me) || await currentMarriage(interaction.guildId, proposal.user_id)) {
        await db.query('DELETE FROM marriages WHERE id = ?', [proposal.id]);
        return interaction.reply({ ephemeral, embeds: [errorEmbed('Too late', 'One of you is already married.')] });
      }
      await db.query("UPDATE marriages SET status = 'married' WHERE id = ?", [proposal.id]);
      const married = successEmbed('💒 Married!', `<@${proposal.user_id}> ❤️ ${interaction.user} are now married!`);
      await interaction.deferReply().catch(() => {}); const kissUrl = await fetchGif('kiss');
      if (kissUrl) married.setImage(kissUrl);
      return animateReply(interaction, [
        infoEmbed('💗💖💗', '💍 The ring slides on…').setColor(0xff69b4),
        infoEmbed('✨💒✨', '🎊💐🎊').setColor(0xff69b4),
        married,
      ]);
    }
    if (sub === 'divorce') {
      const marriage = await currentMarriage(interaction.guildId, me);
      if (!marriage) return interaction.reply({ ephemeral, embeds: [errorEmbed('Not married', 'You are not married.')] });
      await db.query('DELETE FROM marriages WHERE id = ?', [marriage.id]);
      const ex = marriage.user_id === me ? marriage.partner_id : marriage.user_id;
      return revealReply(interaction, { intro: { title: '💔', text: '💍 → 🗑️' }, embed: infoEmbed('💔 Divorced', `${interaction.user} divorced <@${ex}>.`), gif: 'cry' });
    }
    if (sub === 'status') {
      const target = interaction.options.getUser('user') || interaction.user;
      const marriage = await currentMarriage(interaction.guildId, target.id);
      if (!marriage) return revealReply(interaction, { intro: { title: '💍 Checking…', text: '💗 ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('💍 Marriage status', `${target} is single.`), gif: 'shrug' });
      const partner = marriage.user_id === target.id ? marriage.partner_id : marriage.user_id;
      return revealReply(interaction, { intro: { title: '💍 Checking…', text: '💗 ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('💍 Marriage status', `${target} ❤️ <@${partner}> since <t:${Math.floor(new Date(marriage.created_at).getTime() / 1000)}:D>.`), gif: 'handhold' });
    }
    const rows = await db.query("SELECT * FROM marriages WHERE guild_id = ? AND status = 'married' ORDER BY created_at LIMIT 20", [interaction.guildId]).catch(() => []);
    const lines = (rows || []).map((r) => `💍 <@${r.user_id}> ❤️ <@${r.partner_id}>`);
    return revealReply(interaction, { intro: { title: '💒 Opening the registry…', text: '💗 ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('💒 Server marriages', lines.join('\n') || 'No marriages yet.'), gif: 'happy' });
  },
};
