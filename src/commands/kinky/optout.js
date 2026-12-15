// /kinky optout — consent controls, usable in any channel.
const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, infoEmbed } = require('../../utils/embeds');
const { isOptedOut, setOptOut } = require('../../utils/kinkyOptout');
module.exports = {
  data: new SlashCommandBuilder().setName('optout').setDescription('Opt out of (or back into) being targeted by /kinky commands.')
    .addStringOption((o) => o.setName('action').setDescription('What to do').setRequired(true)
      .addChoices(
        { name: 'Opt out — never target me', value: 'out' },
        { name: 'Opt in — targeting is fine', value: 'in' },
        { name: 'Check my status', value: 'status' },
      )),
  async execute(interaction) {
    const action = interaction.options.getString('action');
    if (action === 'status') {
      const out = await isOptedOut(interaction.guildId, interaction.user.id);
      return interaction.reply({ ephemeral: true, embeds: [infoEmbed('🔞 /kinky status', out ? 'You are **opted out** — nobody can target you with /kinky commands in this server.' : 'You are **opted in** — /kinky commands can target you in NSFW channels.')] });
    }
    await setOptOut(interaction.guildId, interaction.user.id, action === 'out');
    return interaction.reply({ ephemeral: true, embeds: [successEmbed('Done', action === 'out' ? 'Opted out. /kinky commands can no longer target you in this server.' : 'Opted back in. See you in the NSFW channel. 😏')] });
  },
};
