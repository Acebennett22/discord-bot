// Startup bot-log announcements (2.2.21): shard launch/finish and command
// reload embeds, posted to each guild's master log channel on ready.
const { EmbedBuilder } = require('discord.js');
const { getLogChannels } = require('./logChannels');

async function announceStartup(client) {
  const shardId = client.shard?.ids?.[0] ?? 0;
  const shardCount = client.shard?.count ?? 1;
  const commandCount = client.commands?.size ?? 0;
  const shardEmbed = (title, desc, state) => new EmbedBuilder()
    .setTitle(`🆙 • ${title}`)
    .setDescription(desc)
    .addFields(
      { name: '🆔 | ID', value: `${shardId + 1}/${shardCount}`, inline: true },
      { name: '📄 | State', value: state, inline: true },
    )
    .setColor(0x5865f2);
  const messages = [
    { embeds: [shardEmbed('Launching shard', 'A shard has just been launched', 'Starting up...')] },
    { content: 'Started refreshing application (/) commands.' },
    { embeds: [shardEmbed('Finishing shard', 'A shard just finished', 'Ready')] },
    { content: `Successfully reloaded ${commandCount} application (/) commands.` },
  ];
  for (const guild of client.guilds.cache.values()) {
    const { master } = await getLogChannels(guild.id).catch(() => ({ master: null }));
    if (!master) continue;
    const channel = guild.channels.cache.get(master) || await guild.channels.fetch(master).catch(() => null);
    if (!channel?.isTextBased()) continue;
    for (const msg of messages) await channel.send(msg).catch(() => {});
  }
}

module.exports = { announceStartup };
