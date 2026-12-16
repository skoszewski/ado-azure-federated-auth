import { createHash } from 'node:crypto';
import { chmodSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import * as tl from 'azure-pipelines-task-lib/task.js';
import * as toolLib from 'azure-pipelines-tool-lib/tool.js';

const TOOL_NAME = 'terraform';
const RELEASES_URL = 'https://api.releases.hashicorp.com/v1/releases/terraform';
const LATEST_RELEASE_URL = `${RELEASES_URL}/latest`;
const PAGE_SIZE = 20;

/**
 * Release metadata returned by the HashiCorp Releases API.
 */
interface Release {
  version: string;
  timestamp_created: string;
  url_shasums: string;
  builds: { os: string; arch: string; url: string }[];
}

const RELEASE_OS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'darwin',
  linux: 'linux',
  win32: 'windows'
};

const RELEASE_ARCH: Partial<Record<NodeJS.Architecture, string>> = {
  arm: 'arm',
  arm64: 'arm64',
  ia32: '386',
  s390x: 's390x',
  x64: 'amd64'
};

/**
 * Resolves the requested Terraform version, takes it from the agent tool cache or downloads,
 * verifies and caches it, and prepends its directory to PATH.
 */
async function run(): Promise<void> {
  try {
    const versionInput = (tl.getInput('version', false) ?? '').trim() || 'latest';

    let version: string | null | undefined;
    let release: Release | undefined;

    if (versionInput.toLowerCase() === 'latest') {
      // "latest" is resolved online on every run.
      const releaseFile = await toolLib.downloadToolWithRetries(LATEST_RELEASE_URL);
      release = JSON.parse(readFileSync(releaseFile, 'utf8')) as Release;
      version = toolLib.cleanVersion(release.version);

      if (version === null) {
        throw new Error(`The latest Terraform release has an invalid version: ${release.version}.`);
      }

      console.log(`The latest Terraform release is ${version}.`);
    } else if (toolLib.isExplicitVersion(versionInput)) {
      version = toolLib.cleanVersion(versionInput);
    } else {
      version = toolLib.evaluateVersions(toolLib.findLocalToolVersions(TOOL_NAME), versionInput);
    }

    let toolPath: string | undefined = version
      ? toolLib.findLocalTool(TOOL_NAME, version)
      : undefined;

    if (toolPath) {
      console.log(`Terraform ${version} found in the tool cache.`);
    } else {
      if (release === undefined) {
        // Pages are ordered by creation time, so a range needs all of them to find the highest match.
        const releases: Release[] = [];
        let after: string | undefined;

        while (true) {
          const query = new URLSearchParams({ limit: String(PAGE_SIZE) });

          if (after !== undefined) {
            query.set('after', after);
          }

          const pageFile = await toolLib.downloadToolWithRetries(`${RELEASES_URL}?${query}`);
          const page = JSON.parse(readFileSync(pageFile, 'utf8')) as Release[];
          releases.push(...page);

          const found = version && page.some((item) => toolLib.cleanVersion(item.version) === version);

          if (found || page.length < PAGE_SIZE) {
            break;
          }

          after = page[page.length - 1].timestamp_created;
        }

        if (!version) {
          version = toolLib.evaluateVersions(
            releases.map((item) => item.version),
            versionInput
          );
        }

        release = releases.find((item) => toolLib.cleanVersion(item.version) === version);
      }

      if (!version || release === undefined) {
        throw new Error(`No Terraform release matches the version specifier: ${versionInput}.`);
      }

      const releaseOs = RELEASE_OS[process.platform];
      const releaseArch = RELEASE_ARCH[process.arch];
      const build = release.builds.find((item) => item.os === releaseOs && item.arch === releaseArch);

      if (build === undefined) {
        throw new Error(
          `Terraform ${version} has no published build for ${process.platform}/${process.arch}.`
        );
      }

      const archiveName = posix.basename(new URL(build.url).pathname);

      console.log(`Downloading Terraform ${version} for ${releaseOs}/${releaseArch}.`);

      const checksumsFile = await toolLib.downloadToolWithRetries(release.url_shasums);
      const expectedHash = readFileSync(checksumsFile, 'utf8')
        .split('\n')
        .map((line) => line.trim().split(/\s+/))
        .find(([, fileName]) => fileName === archiveName)?.[0];

      if (expectedHash === undefined) {
        throw new Error(`${release.url_shasums} contains no checksum for ${archiveName}.`);
      }

      const archiveFile = await toolLib.downloadToolWithRetries(build.url);
      const actualHash = createHash('sha256').update(readFileSync(archiveFile)).digest('hex');

      if (actualHash !== expectedHash.toLowerCase()) {
        throw new Error(
          `SHA256 mismatch for ${archiveName}: expected ${expectedHash}, got ${actualHash}.`
        );
      }

      const extractedDir = await toolLib.extractZip(archiveFile);

      if (process.platform !== 'win32') {
        chmodSync(join(extractedDir, TOOL_NAME), 0o755);
      }

      toolPath = await toolLib.cacheDir(extractedDir, TOOL_NAME, version);
      console.log(`Terraform ${version} added to the tool cache.`);
    }

    toolLib.prependPath(toolPath);

    tl.setResult(tl.TaskResult.Succeeded, `Terraform ${version} is available on PATH.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    tl.error(message);
    tl.setResult(tl.TaskResult.Failed, `Failed to install the Terraform CLI: ${message}`);
  }
}

await run();
