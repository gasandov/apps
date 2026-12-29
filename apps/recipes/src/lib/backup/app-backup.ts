import { Platform } from 'react-native';

import { readPhoto, removePhoto, restorePhoto } from '@/lib/photo-storage';
import { appMembership } from '@/lib/sync/app-membership';

import { createBackupTarget, pickBackupFile } from './backup-file';
import { createBackupJob } from './backup-job';
import { loadBackupTools } from './load-backup-tools';

/** The app's one backup job. */
export const appBackup = createBackupJob({
  loadTools: loadBackupTools,
  createTarget: createBackupTarget,
  pickFile: pickBackupFile,
  photos: { readPhoto, restorePhoto, removePhoto },
  isWeb: Platform.OS === 'web',
  getSpaceId() {
    const membership = appMembership.getState();
    return membership.status === 'member' ? membership.id : undefined;
  },
});
