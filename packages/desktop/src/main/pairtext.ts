// What the approval dialog for a command-line pairing code says (kept apart from Electron so a test can load it).
/** The label comes from whoever ran the command (a Bot can): one plain line, no quotes or line breaks, so it cannot dress up the message. */
export const plainLabel = (s: string): string => s.replace(/[\p{C}\p{Z}"'`]+/gu, ' ').trim().slice(0, 60)
export const pairRequestText = (r: { grant: string; label?: string; tag?: string }): { message: string; detail: string } => ({
  message: `Allow a pairing code from the tabs command${r.label && plainLabel(r.label) ? ` for ${plainLabel(r.label)}` : ''}?${r.tag ? ` (request ${r.tag})` : ''}`,
  detail: `${r.grant === 'owner' ? 'Whoever redeems it gets full control of Tabs on this computer: they can approve actions, change settings and run commands.' : 'Whoever redeems it can chat with your Bots and use their tools from the other computer or phone.'}\n\nThe code does not work until you approve it here. If the number is not the one your command printed, or you did not just run \`tabs pair\`, \`tabs up\` or \`tabs serve --pair\` yourself, choose Deny. A Bot can run those commands too.`,
})
