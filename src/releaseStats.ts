import {
  compareBuild,
  gte,
  lt,
  major,
  minor,
  minVersion,
  patch,
  prerelease,
  satisfies,
} from 'semver';
import type { Asset, Release, Repository } from '@/types';

export function filterReleasesByArchitecture(
  releases: Release[],
  arch: string,
): Release[] {
  return releases.filter((release) =>
    release.assets.some((asset) => asset.architecture === arch),
  );
}

export interface JaspAbiEpoch {
  /** Semver range of installed JASP versions belonging to this ABI epoch. */
  jaspRange: string;
  /** Inclusive minimum release `jasp` version floor accepted by this epoch. */
  minReleaseJaspVersion: string;
  /** Optional exclusive upper bound on release `jasp` version floor. */
  maxReleaseJaspVersion?: string;
}

/**
 * ABI compatibility lookup table mapping installed JASP versions to the
 * supported range of module release `jasp` floors (R / JAGS / binary ABI).
 *
 * Add a new entry whenever a JASP release breaks binary/R/JAGS compatibility
 * so older modules are automatically hidden from newer JASP installs (and
 * newer modules from older installs) without changing JASP Desktop or editing
 * existing GitHub releases.
 */
export const JASP_ABI_EPOCHS: readonly JaspAbiEpoch[] = [
  // R 4.5.2 + JAGS 4.x
  {
    jaspRange: '<1.0.0',
    minReleaseJaspVersion: '0.0.0',
    maxReleaseJaspVersion: '1.0.0',
  },
  // R 4.6.2 + JAGS 5.x
  {
    jaspRange: '>=1.0.0',
    minReleaseJaspVersion: '1.0.0',
  },
];

export function findAbiEpoch(
  installedVersion: string,
): JaspAbiEpoch | undefined {
  return JASP_ABI_EPOCHS.find((epoch) =>
    satisfies(installedVersion, epoch.jaspRange),
  );
}

/**
 * Returns the index in `JASP_ABI_EPOCHS` that owns a release's `jasp` version
 * range floor (e.g. `>=0.95.1` -> 0, `>=1.0.0` -> 1), or `-1` if the range
 * cannot be parsed or does not match any epoch.
 */
export function findAbiEpochIndexForReleaseRange(
  jaspVersionRange: string,
): number {
  const releaseMin = minVersion(jaspVersionRange);
  if (!releaseMin) {
    return -1;
  }
  return JASP_ABI_EPOCHS.findIndex(
    (epoch) =>
      !lt(releaseMin, epoch.minReleaseJaspVersion) &&
      (!epoch.maxReleaseJaspVersion ||
        lt(releaseMin, epoch.maxReleaseJaspVersion)),
  );
}

export function isReleaseCompatibleWithJasp(
  release: Release,
  installedVersion: string,
): boolean {
  const range = release.jaspVersionRange ?? '';
  if (!satisfies(installedVersion, range)) {
    return false;
  }
  const epoch = findAbiEpoch(installedVersion);
  if (!epoch) {
    return true;
  }
  const releaseMin = minVersion(range);
  if (!releaseMin) {
    return false;
  }
  if (lt(releaseMin, epoch.minReleaseJaspVersion)) {
    return false;
  }
  if (
    epoch.maxReleaseJaspVersion &&
    gte(releaseMin, epoch.maxReleaseJaspVersion)
  ) {
    return false;
  }
  return true;
}

export function findReleaseThatSatisfiesInstalledJaspVersion(
  releases: Release[],
  installed_version: string,
): Release | undefined {
  return releases.find((release) =>
    isReleaseCompatibleWithJasp(release, installed_version),
  );
}

interface BaseInstallAction {
  asset: Asset;
  to: string;
}

interface BaseFromAction extends BaseInstallAction {
  from: string;
}

export interface InstallStableAction extends BaseInstallAction {
  type: 'install-stable';
}

export interface UpdateStableAction extends BaseFromAction {
  type: 'update-stable';
}

interface BaseUninstallAction {
  moduleId: string;
  from: string;
}

export interface UninstallPreReleaseAction extends BaseUninstallAction {
  type: 'uninstall-pre-release';
}

export interface InstallPreReleaseAction extends BaseInstallAction {
  type: 'install-pre-release';
}

export interface UpdatePreReleaseAction extends BaseFromAction {
  type: 'update-pre-release';
}

export interface DowngradeStableAction extends BaseFromAction {
  type: 'downgrade-stable';
}

export interface UninstallAction extends BaseUninstallAction {
  type: 'uninstall';
}

export type AnyAction =
  | InstallStableAction
  | UpdateStableAction
  | UninstallPreReleaseAction
  | InstallPreReleaseAction
  | UpdatePreReleaseAction
  | DowngradeStableAction
  | UninstallAction;

export interface ReleaseStats {
  repo: Repository;
  latestStableRelease?: Release;
  latestPreRelease?: Release;
  installedVersion?: string;
  latestVersionIs?: 'stable' | 'pre-release' | 'installed';
  actions: AnyAction[];
}

function jaspVersionToSemver(version: string): string {
  if (isJaspStableReleaseVersion(version)) {
    //'0.95.5-release.1 in semver 0.95.5+1
    return version.replace('-release.', '+');
  }
  if (isJaspBetaVersion(version)) {
    return version;
  }
  return version;
}

function isJaspBetaVersion(version: string): boolean {
  // 0.95.5-beta.0
  return /\d+\.\d+\.\d+-beta\.\d+/.test(version);
}

function isJaspStableReleaseVersion(version: string): boolean {
  // 0.95.5-release.1
  return /^\d+\.\d+\.\d+-release\.\d+$/.test(version);
}

export function isPreRelease(version: string): boolean {
  const semver = jaspVersionToSemver(version);
  return prerelease(semver) !== null;
}

/**
 * Whether the candidateVersion is newer than the currentVersion.
 */
export function isNewerVersion(
  currentVersion: string,
  candidateVersion: string,
): boolean {
  const currentSemVersion = jaspVersionToSemver(currentVersion);
  const candidateSemVersion = jaspVersionToSemver(candidateVersion);
  const compareResult = compareBuild(currentSemVersion, candidateSemVersion);
  return compareResult === -1;
}

export function isSamePatchVersion(
  installedVersion: string,
  latestPreReleaseVersion: string | undefined,
): boolean {
  const installedSemver = jaspVersionToSemver(installedVersion);
  const preReleaseSemver =
    latestPreReleaseVersion !== undefined
      ? jaspVersionToSemver(latestPreReleaseVersion)
      : undefined;
  return (
    !!installedSemver &&
    !!preReleaseSemver &&
    major(installedSemver) === major(preReleaseSemver) &&
    minor(installedSemver) === minor(preReleaseSemver) &&
    patch(installedSemver) === patch(preReleaseSemver)
  );
}

function actionableOutsideQt(action: AnyAction): boolean {
  return action.type !== 'uninstall' && action.type !== 'uninstall-pre-release';
}

interface ResolveReleaseStatsOptions {
  installedJaspVersion: string;
  allowPreRelease: boolean;
  arch: string;
  installedModules: { [x: string]: string };
  uninstallableModules: string[];
  insideQt: boolean;
}

export function resolveReleaseStats(
  repo: Repository,
  options: ResolveReleaseStatsOptions,
): ReleaseStats {
  const latestStableRelease = findReleaseThatSatisfiesInstalledJaspVersion(
    filterReleasesByArchitecture(repo.releases, options.arch),
    options.installedJaspVersion,
  );
  const latestPreRelease = findReleaseThatSatisfiesInstalledJaspVersion(
    filterReleasesByArchitecture(repo.preReleases, options.arch),
    options.installedJaspVersion,
  );
  const latestStableReleaseVersion = latestStableRelease?.version;
  const latestPreReleaseVersion = latestPreRelease?.version;
  const stableAsset = latestStableRelease?.assets.find(
    (a) => a.architecture === options.arch,
  );
  const preReleaseAsset = latestPreRelease?.assets.find(
    (a) => a.architecture === options.arch,
  );
  const installedVersion: string | undefined =
    options.installedModules[repo.id];
  const latestPreReleaseIsNewerThanStable =
    options.allowPreRelease &&
    latestPreReleaseVersion !== undefined &&
    (latestStableReleaseVersion === undefined ||
      isNewerVersion(latestStableReleaseVersion, latestPreReleaseVersion));
  const canUpdateToStable =
    installedVersion !== undefined &&
    latestStableReleaseVersion !== undefined &&
    isNewerVersion(installedVersion, latestStableReleaseVersion);
  // A pre-release of the installed version line (e.g. installed
  // 0.96.1-release.12 and latest pre-release 0.96.1-beta.1) is not newer
  // than the installed stable, but it should still be offered so users
  // can switch to the beta channel.
  const canSwitchToPreReleaseOfInstalledLine =
    installedVersion !== undefined &&
    latestPreReleaseVersion !== undefined &&
    installedVersion !== latestPreReleaseVersion &&
    isSamePatchVersion(installedVersion, latestPreReleaseVersion) &&
    !isNewerVersion(installedVersion, latestPreReleaseVersion);
  const canUpdateToPreRelease =
    options.allowPreRelease &&
    installedVersion !== undefined &&
    latestPreReleaseVersion !== undefined &&
    (isNewerVersion(installedVersion, latestPreReleaseVersion) ||
      canSwitchToPreReleaseOfInstalledLine);
  const installedIsPreRelease =
    installedVersion && isPreRelease(installedVersion);
  let latestVersionIs: ReleaseStats['latestVersionIs'];
  const latestPreReleaseSamePatchAsLatestStable =
    !!latestStableReleaseVersion &&
    isSamePatchVersion(latestStableReleaseVersion, latestPreReleaseVersion);
  if (installedVersion) {
    latestVersionIs = 'installed';
    if (canUpdateToStable && !latestPreReleaseIsNewerThanStable) {
      latestVersionIs = 'stable';
    } else if (canUpdateToPreRelease && !canSwitchToPreReleaseOfInstalledLine) {
      latestVersionIs = 'pre-release';
    }
  } else {
    if (latestPreReleaseIsNewerThanStable) {
      latestVersionIs = 'pre-release';
    } else if (latestStableRelease !== undefined) {
      latestVersionIs = 'stable';
    }
  }
  const actions: AnyAction[] = [];
  if (stableAsset && latestStableReleaseVersion) {
    if (!installedVersion) {
      actions.push({
        type: 'install-stable',
        asset: stableAsset,
        to: latestStableReleaseVersion,
      });
    } else if (canUpdateToStable) {
      actions.push({
        type: 'update-stable',
        asset: stableAsset,
        to: latestStableReleaseVersion,
        from: installedVersion,
      });
    }
  }
  if (options.allowPreRelease && preReleaseAsset && latestPreReleaseVersion) {
    if (!installedVersion) {
      if (latestPreReleaseSamePatchAsLatestStable) {
        // do not offer pre-release with same patch version as stable
      } else {
        actions.push({
          type: 'install-pre-release',
          asset: preReleaseAsset,
          to: latestPreReleaseVersion,
        });
      }
    } else if (canUpdateToPreRelease) {
      actions.push({
        type: 'update-pre-release',
        asset: preReleaseAsset,
        to: latestPreReleaseVersion,
        from: installedVersion,
      });
    }
  }

  if (
    installedVersion &&
    options.uninstallableModules.includes(repo.id) &&
    !installedIsPreRelease
  ) {
    actions.push({
      type: 'uninstall',
      moduleId: repo.id,
      from: installedVersion,
    });
  }
  if (
    installedVersion &&
    options.uninstallableModules.includes(repo.id) &&
    installedIsPreRelease
  ) {
    actions.push({
      type: 'uninstall-pre-release',
      moduleId: repo.id,
      from: installedVersion,
    });
  }

  // Downgrade from pre-release to stable
  // for example 3.0.0-beta.1 -> 2.0.0-release.0 (pre-release installed is newer than available stable)
  if (
    installedVersion !== undefined &&
    installedIsPreRelease &&
    latestStableReleaseVersion !== undefined &&
    stableAsset &&
    isNewerVersion(latestStableReleaseVersion, installedVersion)
  ) {
    actions.push({
      type: 'downgrade-stable',
      asset: stableAsset,
      to: latestStableReleaseVersion,
      from: installedVersion,
    });
  }

  const actionableActions = options.insideQt
    ? actions
    : actions.filter(actionableOutsideQt);

  return {
    repo,
    latestStableRelease,
    latestPreRelease: options.allowPreRelease ? latestPreRelease : undefined,
    installedVersion,
    latestVersionIs,
    actions: actionableActions,
  };
}
