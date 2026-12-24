// /changelog-refresh (2.0.3): re-post the running version's changelog
// embed to this server's configured changelog channel, even if it was
// already posted — the refresh for when the changelog text was edited
// after the startup post. The content is parsed fresh from CHANGELOG.md
// at call time, so an edited entry posts its new text. Only members with
// Manage Server (which includes Administrators) may use it; anyone else
// gets an ephemeral denial. Guild-only. Public command: any server admin
// can run it in their own server (it posts to that server's configured
// changelog channel, set on the dashboard Log Channels tab).
//
// 2.0.4: optional `version` posts THAT version's entry instead (the way
// to post an already-skipped version, e.g. 2.0.2 after 2.0.3 already
// posted). An unknown version replies ephemerally and posts nothing.
//
// 3.2.6: `all:true` (or `version:all`) posts the FULL changelog history
// from the beginning, oldest to newest, into the changelog channel —
// chunked embeds, paced sends, versions already in the channel skipped,
// so re-running resumes instead of duplicating. Progress is reported on
// the deferred reply while it runs.
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { errorEmbed, successEmbed, infoEmbed } = require('../../utils/embeds');
const { refreshChangelogForGuild, postAllChangelogHistory } = require('../../utils/changelogPoster');
const { ephemeralReplies } = require('../../utils/ephemeral');

async function runHistoryBackfill(interaction, ephemeral) {
  await interaction.deferReply({ ephemeral });
  let lastEdit = 0;
  const result = await postAllChangelogHistory(interaction.guild, {
    onProgress: async ({ postedCount, totalToPost, skippedCount }) => {
      const now = Date.now();
      if (now - lastEdit < 5000 && postedCount < totalToPost) return;
      lastEdit = now;
      await interaction.editReply({
        embeds: [infoEmbed('Posting changelog history…', `Posted ${postedCount} of ${totalToPost} versions so far${skippedCount ? ` (${skippedCount} already in the channel, skipped)` : ''}. This runs oldest to newest and can take a few minutes — leave it running.`)],
      }).catch(() => {});
    },
  });
  const where = result.channelName ? `#${result.channelName}` : 'the changelog channel';
  if (result.status === 'posted') {
    const range = result.firstVersion && result.lastVersion ? ` (v${result.firstVersion} → v${result.lastVersion})` : '';
    let text = `Full changelog history is in ${where}${range}: ${result.postedCount} version(s) posted`;
    text += result.skippedCount
      ? `, ${result.skippedCount} already there and skipped.`
      : '.';
    return interaction.editReply({ embeds: [successEmbed('Changelog history posted', text)] });
  }
  if (result.reason === 'already-running') {
    return interaction.editReply({ embeds: [errorEmbed('Already running', 'A changelog history backfill is already running in this server — wait for it to finish, then run it again if needed (already-posted versions are skipped).')] });
  }
  if (result.reason === 'no-channel') {
    return interaction.editReply({ embeds: [errorEmbed('No changelog channel', 'This server has no changelog channel set — pick one on the dashboard Log Channels tab first.')] });
  }
  if (result.reason === 'channel-missing') {
    return interaction.editReply({ embeds: [errorEmbed('Channel missing', 'The saved changelog channel no longer exists in this server — pick another one on the dashboard first.')] });
  }
  if (result.reason === 'channel-not-text') {
    return interaction.editReply({ embeds: [errorEmbed('Not a text channel', 'The saved changelog channel is not a text channel — pick another one on the dashboard first.')] });
  }
  if (result.reason === 'history-scan-failed') {
    return interaction.editReply({ embeds: [errorEmbed('Could not read channel history', `I could not read ${where} to check which versions are already posted, so I stopped rather than risk duplicates. Make sure I can View Channel and Read Message History there, then try again.`)] });
  }
  if (result.status === 'partial') {
    return interaction.editReply({ embeds: [errorEmbed('History backfill stopped partway', `Posted ${result.postedCount} version(s) to ${where}, then sending failed at v${result.failedVersion} (${result.remainingCount} left). Check my permissions in ${where} and run \`/changelog-refresh all:true\` again — versions already posted are skipped, so it resumes where it stopped.`)] });
  }
  return interaction.editReply({ embeds: [errorEmbed('History backfill failed', 'I could not post the changelog history — check that I can see, read history, and send messages in the changelog channel and try again.')] });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('changelog-refresh')
    .setDescription('Post the changelog to the changelog channel: current version, one version, or all history.')
    .addStringOption((o) => o.setName('version').setDescription('Version to post, e.g. 2.0.2 — or "all" for the full history. Empty = current version.').setRequired(false))
    .addBooleanOption((o) => o.setName('all').setDescription('Post the full changelog history from the beginning, oldest to newest.').setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ embeds: [errorEmbed('Server only', 'The changelog can only be re-posted in a server.')], ephemeral });
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ embeds: [errorEmbed('Not allowed', 'Only members with Manage Server can re-post the changelog.')], ephemeral });
    }
    const version = interaction.options.getString('version')?.trim() || undefined;
    const all = interaction.options.getBoolean('all') === true || version?.toLowerCase() === 'all';
    if (all) return runHistoryBackfill(interaction, ephemeral);
    const result = await refreshChangelogForGuild(interaction.guild, version ? { version } : {});
    if (result.status === 'posted') {
      const where = result.channelName ? `#${result.channelName}` : 'the changelog channel';
      let text = version
        ? `v${result.version} was posted to ${where}.`
        : `v${result.version} was posted to ${where} again with the current changelog text.`;
      if (result.deletedCount > 0) text += ` The previous post for v${result.version} was deleted.`;
      return interaction.reply({ embeds: [successEmbed('Changelog re-posted', text)], ephemeral });
    }
    if (result.reason === 'no-channel') {
      return interaction.reply({ embeds: [errorEmbed('No changelog channel', 'This server has no changelog channel set — pick one on the dashboard Log Channels tab first.')], ephemeral });
    }
    if (result.reason === 'no-entry') {
      return interaction.reply({ embeds: [errorEmbed('No changelog entry', `There is no changelog entry for v${result.version} — nothing to re-post.`)], ephemeral });
    }
    if (result.reason === 'channel-missing') {
      return interaction.reply({ embeds: [errorEmbed('Channel missing', 'The saved changelog channel no longer exists in this server — pick another one on the dashboard first.')], ephemeral });
    }
    if (result.reason === 'channel-not-text') {
      return interaction.reply({ embeds: [errorEmbed('Not a text channel', 'The saved changelog channel is not a text channel — pick another one on the dashboard first.')], ephemeral });
    }
    return interaction.reply({ embeds: [errorEmbed('Re-post failed', 'I could not post the changelog — check that I can see and send messages in the changelog channel and try again.')], ephemeral });
  },
};
