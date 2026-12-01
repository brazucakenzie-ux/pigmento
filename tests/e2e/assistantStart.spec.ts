// AI assistants: when `Pigmento --mcp` has to start Pigmento itself, the Pigmento it starts must
// not hold on to the client's pipes, so the client can disconnect while Pigmento stays open.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const electronExe = createRequire(__filename)('electron') as unknown as string;

/** Pigmento's processes started on a profile (its renderers name the profile; their parent is its main process). */
function stopPigmentoOn(profile: string): void {
  const script = `$p = '${profile.replace(/'/g, "''")}'; Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like "*--user-data-dir=*$p*" } | ForEach-Object { $_.ParentProcessId } | Sort-Object -Unique | ForEach-Object { taskkill /PID $_ /T /F 2>$null | Out-Null }`;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { stdio: 'ignore' });
}

test('a client that started Pigmento through --mcp can disconnect while Pigmento stays open', async () => {
  test.setTimeout(90_000);
  const profile = mkdtempSync(path.join(tmpdir(), 'pigmento-e2e-start-'));
  const transport = new StdioClientTransport({
    command: electronExe,
    args: ['.', '--mcp'],
    cwd: path.resolve(__dirname, '../..'),
    env: { ...(process.env as Record<string, string>), PIGMENTO_USER_DATA: profile, PIGMENTO_E2E: '1' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'e2e-start', version: '1.0.0' });
  try {
    await client.connect(transport);
    // No Pigmento is running on this profile: using a tool starts it.
    const r = await client.callTool({ name: 'get_picture_info', arguments: {} });
    expect(r.isError).toBeFalsy();
    // Disconnecting: the bridge ends, and its pipes close with it (nothing else holds them).
    const ended = new Promise<number>((resolve) => {
      const was = transport.onclose;
      const t0 = Date.now();
      transport.onclose = () => {
        was?.();
        resolve(Date.now() - t0);
      };
    });
    await client.close();
    const ms = await Promise.race([ended, new Promise<number>((resolve) => setTimeout(() => resolve(-1), 5000))]);
    expect(ms, 'the client’s pipes to Pigmento --mcp stayed open after it disconnected').toBeGreaterThanOrEqual(0);
    // Pigmento itself is still open: a new client reaches it straight away.
    const again = new Client({ name: 'e2e-again', version: '1.0.0' });
    await again.connect(new StdioClientTransport({ command: electronExe, args: ['.', '--mcp'], cwd: path.resolve(__dirname, '../..'), env: { ...(process.env as Record<string, string>), PIGMENTO_USER_DATA: profile, PIGMENTO_E2E: '1' }, stderr: 'pipe' }));
    expect((await again.callTool({ name: 'list_windows', arguments: {} })).isError).toBeFalsy();
    await again.close();
  } finally {
    await client.close().catch(() => undefined);
    stopPigmentoOn(profile);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
