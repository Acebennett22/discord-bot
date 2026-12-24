const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const config = require('../../utils/config');
const { infoEmbed } = require('../../utils/embeds');
const { ephemeralReplies } = require('../../utils/ephemeral');
const { DONATE_BLURB, donateState } = require('../../utils/donate');

// /utility donate (3.1.1): utility folder, so it consolidates under
// the utility parent (21 of 25 subcommands before this; tools is at
// the 25 cap) with no doubled name. The link is config.donateUrl —
// unset means "not set up yet", never a broken button.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('donate')
    .setDescription('Support Oracle Raven — donations keep the bot running.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const { configured, url } = donateState(config.donateUrl);
    if (!configured) {
      return interaction.reply({
        ephemeral,
        embeds: [infoEmbed('💜 Support Oracle Raven', `${DONATE_BLURB}\n\nDonations aren't set up yet — check back soon, and thank you for thinking of it.`)],
      });
    }
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setLabel('Donate').setEmoji('💜').setStyle(ButtonStyle.Link).setURL(url),
    );
    return interaction.reply({
      ephemeral,
      embeds: [infoEmbed('💜 Support Oracle Raven', DONATE_BLURB)],
      components: [row],
    });
  },
};
