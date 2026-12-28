/**
 * Most visits never make or restore a backup, so its code is loaded only when one does.
 * It is alone here because Jest can't run `import()`: tests replace this file.
 */
export const loadBackupTools = () => import('./backup-tools');
