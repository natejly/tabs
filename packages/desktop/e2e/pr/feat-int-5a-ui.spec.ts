import type { AppRow, IntegrationItem } from '@boathouse/protocol'
import { expect, setMainSize, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// Settings > Integrations: every card state, the Connect dialogs (Linear, Context7 review, Slack bring-your-own) and the states the dialogs can show.
// The server is the throwaway fake-provider one; the integrations routes are stubbed in the renderer so no real service is contacted and no sign-in browser opens
// (the Slack sign-in fails at `start`, before the browser step). Shots go to test-results/screenshots/int-5a/<project>/ (UPDATE_SCREENSHOTS=1: e2e/artifacts).

const item = (o: Partial<IntegrationItem>): IntegrationItem => ({ id: 'x', name: 'X', description: 'A service.', category: 'work', icon: 'plug', homepage: 'https://example.com', status: 'unverified', state: 'available', ...o })
const row = (o: Partial<AppRow>): AppRow => ({ id: 'mcp:x', name: 'X', icon: 'plug', integration: 'x', description: '', kind: 'mcp', state: 'ready', usedBy: [], tools: [], version: '1', enabledGlobally: true, ...o })
const ITEMS: IntegrationItem[] = [
  item({ id: 'notion', name: 'Notion', description: 'Pages and databases.', state: 'connected', status: 'verified', auth: { kind: 'oauth', client: 'dcr' } }),
  item({ id: 'linear', name: 'Linear', description: 'Issues and projects.', auth: { kind: 'oauth', client: 'dcr' }, redirectPorts: [48986], server: { host: 'mcp.linear.app', path: '/mcp', variants: [{ id: 'full', name: 'Read and change', path: '/mcp' }, { id: 'ro', name: 'Read only', path: '/mcp/ro' }] } }),
  item({ id: 'slack', name: 'Slack', description: 'Channels and messages.', needs: 'vendor-app', byo: true, auth: { kind: 'oauth', client: 'byo' }, redirectPorts: [48987], docs: 'https://api.slack.com/apps' }),
  item({ id: 'sentry', name: 'Sentry', description: 'Errors and releases.', category: 'dev', state: 'connected', auth: { kind: 'oauth', client: 'dcr' } }),
  item({ id: 'github', name: 'GitHub', description: 'Repos, issues, pull requests.', category: 'dev', state: 'connected', auth: { kind: 'oauth', client: 'dcr' } }),
  item({ id: 'stripe', name: 'Stripe', description: 'Payments and customers.', category: 'data', state: 'connected', auth: { kind: 'oauth', client: 'dcr' } }),
  item({ id: 'context7', name: 'Context7', description: 'Library documentation.', category: 'dev', auth: { kind: 'none' } }),
  item({ id: 'figma', name: 'Figma', description: 'Design files.', category: 'data', needs: 'vendor-listing', blocker: 'Figma has not opened its server to third-party apps yet.' }),
]
const ROWS: AppRow[] = [
  row({ id: 'mcp:notion', name: 'Notion', integration: 'notion', account: { label: 'work@example.com' } as AppRow['account'] }),
  row({ id: 'mcp:sentry', name: 'Sentry', integration: 'sentry', state: 'needs_connection', account: { label: 'dev@example.com' } as AppRow['account'] }),
  row({ id: 'mcp:github', name: 'GitHub', integration: 'github', reachable: false, reachClass: 'timeout' }),
  row({ id: 'mcp:stripe', name: 'Stripe', integration: 'stripe', state: 'needs_review' }),
]
const REVIEW = { step: 'review', name: 'Context7', hash: 'h1', tools: [{ name: 'resolve_library_id', description: 'Find a library by name.', class: 'read' }, { name: 'get_docs', description: 'Fetch documentation.', class: 'read' }] }
const GUIDE = { manifest: { display_information: { name: 'Tabs' }, oauth_config: { redirect_urls: ['http://127.0.0.1:48987/callback'], scopes: { user: ['channels:read', 'chat:write', 'search:read'] } } }, consoleUrl: 'https://api.slack.com/apps', redirectUrls: ['http://127.0.0.1:48987/callback'] }

test('Integrations: every state, the dialogs and the error banners', async ({ page, env }, testInfo) => {
  const dir = (n: string) => shotPath('int-5a', testInfo.project.name, `${n}.png`)
  const log: { path: string; body: any }[] = []
  let failStart = true
  await stubApi(page, /^\/api\/(integrations|plugins\/manage|apps\/)/, ({ method, path, body }) => {
    log.push({ path: `${method} ${path}`, body })
    if (path === '/api/integrations') return { json: { items: ITEMS } }
    if (path === '/api/plugins/manage') return { json: ROWS }
    if (path === '/api/apps/mcp/servers/stripe') return { json: { url: 'https://mcp.stripe.example/mcp', pendingHash: 'h2', diff: { added: ['create_refund'], removed: [], changed: ['list_charges'] } } }
    if (path === '/api/integrations/slack/manifest') return { json: GUIDE }
    if (path === '/api/integrations/github/retry') return { status: 502, json: { error: 'GitHub did not answer. Check your connection and try again.' } }
    if (path === '/api/apps/mcp%3Acontext7/connect') return { json: body.step === 'approve' ? { step: 'done', id: 'context7' } : REVIEW }
    if (path === '/api/apps/mcp%3Aslack/connect') return body.step === 'start' && failStart ? { status: 400, json: { error: 'Slack refused the sign-in: redirect address not on the app.' } } : { json: { step: 'start', url: 'https://slack.example/authorize' } }
    return undefined
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openSettingsPage(page, 'Integrations')
  await expect(page.getByRole('heading', { name: 'Work' })).toBeVisible()
  await expect(page.getByTestId('integration-signin-sentry')).toBeVisible()
  await expect(page.getByTestId('integration-retry-github')).toBeVisible()
  await expect(page.getByTestId('integration-review-stripe')).toBeVisible()
  await page.screenshot({ path: dir('1-grid') })

  // the page error banner (Retry fails)
  await page.getByTestId('integration-retry-github').click()
  await expect(page.locator('.banner.error, [role="alert"]').first()).toBeVisible()
  await page.screenshot({ path: dir('2-grid-error-banner') })

  // a card opened in place: connected, needs sign-in
  await page.getByRole('button', { name: /Notion/ }).first().click()
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible()
  await page.screenshot({ path: dir('3-stub-connected') })
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('button', { name: /Sentry/ }).first().click()
  await page.screenshot({ path: dir('4-stub-needs-signin') })
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('button', { name: /GitHub/ }).first().click()
  await page.screenshot({ path: dir('5-stub-unreachable') })
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('button', { name: /Stripe/ }).first().click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: dir('6-detail-review-changes') })
  await page.getByRole('button', { name: 'Apps', exact: true }).click()

  // Linear (catalog client, access variants)
  await page.getByTestId('integration-connect-linear').click()
  await expect(page.getByRole('dialog', { name: 'Connect Linear' })).toBeVisible()
  await page.waitForTimeout(500)
  await page.screenshot({ path: dir('7-dialog-linear') })
  await page.getByRole('button', { name: 'Cancel' }).click()

  // Context7: no sign-in, review, done
  await page.getByTestId('integration-connect-context7').click()
  await page.getByRole('button', { name: 'Review tools' }).click()
  await expect(page.getByText('resolve_library_id')).toBeVisible()
  await page.screenshot({ path: dir('8-dialog-review') })
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByText(/Connected\./)).toBeVisible()
  await page.screenshot({ path: dir('9-dialog-done') })
  await page.getByRole('button', { name: 'Done' }).click()

  // Slack bring-your-own: fields in view and a hint while Sign in is off; a failed sign-in; Try again only once the secret is retyped
  await page.getByTestId('integration-setup-slack').click()
  await expect(page.getByLabel('Client ID')).toBeVisible()
  await expect(page.getByLabel('Client secret')).toBeInViewport()
  await expect(page.getByText('Enter the client ID and client secret to sign in.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled()
  await expect(page.locator('ol.byo-steps')).toBeVisible()
  await page.waitForTimeout(500)
  await page.screenshot({ path: dir('10-dialog-slack') })
  await page.getByLabel('Client ID').fill('1234.5678')
  await page.getByLabel('Client secret').fill('test-secret-value')
  await page.screenshot({ path: dir('11-dialog-slack-filled') })
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByText('Slack refused the sign-in')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0) // the secret was cleared: no retry that would send none
  expect(log.filter((l) => l.path.endsWith('slack/connect') || l.path.includes('mcp%3Aslack/connect')).every((l) => l.body.step !== 'start' || l.body.clientSecret === 'test-secret-value')).toBe(true)
  await page.screenshot({ path: dir('12-dialog-slack-error-no-retry') })
  await page.getByLabel('Client secret').fill('test-secret-value')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled()
  await page.waitForTimeout(500)
  await page.screenshot({ path: dir('13-dialog-slack-error-retry') })
  await page.getByRole('button', { name: 'Cancel' }).click()
  failStart = false

  // Increase Contrast and Reduce Transparency (the classes the main process sets from the system settings)
  await page.evaluate(() => document.documentElement.classList.add('hi-contrast'))
  await page.screenshot({ path: dir('14-grid-increase-contrast') })
  await page.evaluate(() => { document.documentElement.classList.remove('hi-contrast', 'vibrant'); document.documentElement.classList.add('glass-solid') })
  await page.screenshot({ path: dir('15-grid-reduce-transparency') })
  await page.evaluate(() => document.documentElement.classList.remove('glass-solid'))

  // the smallest window
  await setMainSize(env.app, page, 760, 480)
  await page.waitForTimeout(300)
  await page.screenshot({ path: dir('16-grid-760x480') })
  await page.getByTestId('integration-setup-slack').click()
  await expect(page.getByLabel('Client secret')).toBeAttached()
  await page.waitForTimeout(500)
  await page.screenshot({ path: dir('17-dialog-slack-760x480') })
  await page.getByLabel('Client secret').scrollIntoViewIfNeeded()
  await expect(page.getByLabel('Client secret')).toBeInViewport()
})
