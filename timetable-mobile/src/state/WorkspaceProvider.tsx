import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { emptyWorkspace, sampleWorkspace } from '../domain/defaults';
import { DataSource, Workspace } from '../domain/types';
import { exportWorkspace, importWorkspace, loadWorkspace, saveWorkspace, hasOrganizationWorkspace } from '../storage/workspaceStorage';
import { confirmDestructive } from '../platform/confirm';
import { useNotifications } from './NotificationProvider';
import { useAuth } from '../auth';
import { useSubscription } from '../subscription/SubscriptionProvider';
import { firstWorkspaceQuotaViolation } from '../subscription/workspaceQuotas';

export interface WorkspaceState {
  workspace: Workspace;
  savedWorkspace: Workspace;
  dataSource: DataSource;
  loading: boolean;
  saving: boolean;
  refreshing: boolean;
  dirty: boolean;
  canUndo: boolean;
  update: (recipe: (current: Workspace) => Workspace, description?: string) => void;
  undo: () => void;
  save: (value?: Workspace) => Promise<boolean>;
  reload: () => Promise<void>;
  importJson: () => Promise<void>;
  exportJson: () => Promise<void>;
  switchDataSource: (source: DataSource) => Promise<void>;
  restoreSource: () => void;
  loadSample: () => void;
  reset: () => void;
}

const Context = createContext<WorkspaceState | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { notify } = useNotifications();
  const { user, isLoading: authLoading } = useAuth();
  const { currentPlan } = useSubscription();
  const ownerKey = user?.id;
  const [workspace, setWorkspace] = useState(emptyWorkspace);
  const [savedWorkspace, setSavedWorkspace] = useState(emptyWorkspace);
  const [dataSource, setDataSource] = useState<DataSource>('manual');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const previousRef = useRef<Workspace | null>(null);

  const hydrate = useCallback(async (showRefresh = false) => {
    if (!ownerKey) {
      setWorkspace(emptyWorkspace());
      setSavedWorkspace(emptyWorkspace());
      setDataSource('manual');
      setLoading(false);
      return;
    }
    if (showRefresh) setRefreshing(true);
    try {
      const source = await hasOrganizationWorkspace(ownerKey) ? 'organization' : 'manual';
      const fallback = () => ({ ...emptyWorkspace(), institutionName: user?.organizationName || 'My Institution' });
      let notice: string | undefined;
      const loaded = await loadWorkspace(source, fallback, ownerKey, (message) => { notice = message; });
      setDataSource(source);
      setWorkspace(loaded);
      setSavedWorkspace(loaded);
      setDirty(false);
      previousRef.current = null;
      if (notice) notify(notice, 'info');
      else if (showRefresh) notify('Local workspace reloaded.', 'success');
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Workspace could not be loaded.', 'error');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [notify, ownerKey, user?.organizationName]);

  useEffect(() => { if (!authLoading) void hydrate(); }, [authLoading, hydrate]);

  const undo = useCallback(() => {
    const previous = previousRef.current;
    if (!previous) return;
    setWorkspace(previous);
    previousRef.current = null;
    setDirty(true);
    notify('Last workspace edit undone.', 'success');
  }, [notify]);

  const update = useCallback((recipe: (current: Workspace) => Workspace, description = 'Workspace updated.') => {
    setWorkspace((current) => {
      previousRef.current = current;
      return { ...recipe(current), sourceInfo: current.sourceInfo || { kind: dataSource, label: current.institutionName } };
    });
    setDirty(true);
    notify(description, 'info', 'Undo', undo);
  }, [dataSource, notify, undo]);

  const save = useCallback(async (value = workspace) => {
    if (!ownerKey) {
      notify('Sign in before saving a workspace.', 'error');
      return false;
    }
    const quotaError = firstWorkspaceQuotaViolation(value, currentPlan.quotas);
    if (quotaError) {
      notify(quotaError, 'error');
      return false;
    }
    setSaving(true);
    try {
      const saved = await saveWorkspace(value, dataSource, ownerKey);
      setWorkspace(saved);
      setSavedWorkspace(saved);
      setDirty(false);
      previousRef.current = null;
      notify(`${dataSource === 'organization' ? 'Organization' : 'Manual'} workspace saved on this device.`, 'success');
      return true;
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Workspace could not be saved.', 'error');
      return false;
    } finally {
      setSaving(false);
    }
  }, [workspace, dataSource, notify, ownerKey, currentPlan.quotas]);

  const importJson = useCallback(async () => {
    try {
      const imported = await importWorkspace();
      if (!imported) return;
      const quotaError = firstWorkspaceQuotaViolation(imported, currentPlan.quotas);
      if (quotaError) throw new Error(quotaError);
      previousRef.current = workspace;
      setWorkspace({ ...imported, sourceInfo: { ...(imported.sourceInfo || {}), kind: dataSource, label: imported.institutionName } });
      setDirty(true);
      notify('Workspace imported. Review it, then save.', 'success', 'Undo', undo);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Workspace could not be imported.', 'error');
    }
  }, [workspace, dataSource, notify, undo, currentPlan.quotas]);

  const exportJson = useCallback(async () => {
    try {
      await exportWorkspace(workspace);
      notify('Workspace export is ready.', 'success');
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Workspace could not be exported.', 'error');
    }
  }, [workspace, notify]);

  const switchDataSource = useCallback(async (source: DataSource) => {
    if (source === dataSource) return;
    notify('This data source belongs to a different organization and cannot be selected.', 'error');
  }, [dataSource, notify]);

  const restoreSource = useCallback(() => confirmDestructive(
    'Clear this workspace?',
    'This replaces the current local copy. Export first if you need a backup.',
    'Replace',
    () => {
      previousRef.current = workspace;
      setWorkspace({ ...emptyWorkspace(), institutionName: workspace.institutionName });
      setDirty(true);
      notify('Workspace cleared. Save to keep this change.', 'success', 'Undo', undo);
    },
  ), [dataSource, workspace, notify, undo]);

  const loadSample = useCallback(() => {
    previousRef.current = workspace;
    setWorkspace({ ...sampleWorkspace(), institutionName: workspace.institutionName, sourceInfo: { kind: dataSource, label: 'Sample data' } });
    setDirty(true);
    notify('Sample workspace loaded.', 'success', 'Undo', undo);
  }, [workspace, dataSource, notify, undo]);

  const value = useMemo<WorkspaceState>(() => ({ workspace, savedWorkspace, dataSource, loading, saving, refreshing, dirty, canUndo: Boolean(previousRef.current), update, undo, save, reload: () => hydrate(true), importJson, exportJson, switchDataSource, restoreSource, loadSample, reset: restoreSource }), [workspace, savedWorkspace, dataSource, loading, saving, refreshing, dirty, update, undo, save, hydrate, importJson, exportJson, switchDataSource, restoreSource, loadSample]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useWorkspace() {
  const value = useContext(Context);
  if (!value) throw new Error('useWorkspace must be used inside WorkspaceProvider.');
  return value;
}

export function useDataSource() {
  const { dataSource, switchDataSource } = useWorkspace();
  return { dataSource, switchDataSource };
}
