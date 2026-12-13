import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UI_CACHE_SETTINGS } from '../config/uiSettings';
import type {
  RolePermissionsMatrix,
  RolePermissionsResponse,
  SessionUserInfo,
  UserAccountPublic,
} from '../types/pipeline';
import { apiFetch } from '../utils/apiAuth';
import { extractErrorMessage } from '../utils/formatters';
import { setCachedQuery, useCachedQuery } from '../utils/queryCache';
import { DEFAULT_ROLE_MATRIX, RolePermissionsPanel } from './RolePermissionsPanel';
import { StatusBanner } from './ui';

interface RolesSectionProps {
  currentUser: SessionUserInfo | null;
  onPermissionsUpdated?: () => void;
}

const USERS_QUERY_KEY = '/api/v1/users';
const ROLES_QUERY_KEY = '/api/v1/roles/permissions';

function cloneMatrix(m: RolePermissionsMatrix): RolePermissionsMatrix {
  return {
    admin: { ...m.admin, allowedViews: [...m.admin.allowedViews] },
    operator: { ...m.operator, allowedViews: [...m.operator.allowedViews] },
    viewer: { ...m.viewer, allowedViews: [...m.viewer.allowedViews] },
  };
}

export function RolesSection({ currentUser, onPermissionsUpdated }: RolesSectionProps) {
  const { t } = useTranslation(['administration', 'common']);
  const [matrix, setMatrix] = useState<RolePermissionsMatrix>(() => cloneMatrix(DEFAULT_ROLE_MATRIX));
  const [savedMatrix, setSavedMatrix] = useState<RolePermissionsMatrix>(() =>
    cloneMatrix(DEFAULT_ROLE_MATRIX)
  );
  const [matrixUpdatedAt, setMatrixUpdatedAt] = useState<string | null>(null);
  const [isSavingMatrix, setIsSavingMatrix] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const isAdminSession = !currentUser || currentUser.role === 'admin';

  const {
    data: usersPayload,
    error: usersError,
    isLoading: isLoadingUsers,
    refresh: refreshUsers,
  } = useCachedQuery<{ users: UserAccountPublic[] }>(USERS_QUERY_KEY);

  const {
    data: permPayload,
    error: permError,
    isLoading: isLoadingPerms,
    refresh: refreshPerms,
  } = useCachedQuery<RolePermissionsResponse>(ROLES_QUERY_KEY, {
    staleTimeMs: UI_CACHE_SETTINGS.referenceStaleMs,
  });

  const users = useMemo(() => usersPayload?.users ?? [], [usersPayload]);
  const isLoading = isLoadingUsers || isLoadingPerms;
  const hydratedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!permPayload?.matrix) return;
    const key = permPayload.updatedAt ?? 'loaded';
    if (hydratedRef.current !== key) {
      hydratedRef.current = key;
      setMatrix(cloneMatrix(permPayload.matrix));
      setSavedMatrix(cloneMatrix(permPayload.matrix));
      setMatrixUpdatedAt(permPayload.updatedAt ?? null);
    }
  }, [permPayload]);

  useEffect(() => {
    const err = permError || usersError;
    if (err) {
      setBanner({ kind: 'err', text: t('common:errors.loadFailed', { error: err }) });
    }
  }, [permError, usersError, t]);

  const handleRefreshAll = async () => {
    await Promise.all([refreshUsers(), refreshPerms()]);
  };

  const handleSaveMatrix = async () => {
    setIsSavingMatrix(true);
    setBanner(null);
    try {
      const resp = await apiFetch(ROLES_QUERY_KEY, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matrix }),
      });
      const payload = (await resp.json().catch(() => ({}))) as RolePermissionsResponse & {
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(
          payload.error ||
            t('administration:users.messages.errSaveMatrixStatus', { status: resp.status })
        );
      }
      hydratedRef.current = payload.updatedAt ?? 'saved';
      setCachedQuery(ROLES_QUERY_KEY, payload);
      setMatrix(cloneMatrix(payload.matrix));
      setSavedMatrix(cloneMatrix(payload.matrix));
      setMatrixUpdatedAt(payload.updatedAt);
      onPermissionsUpdated?.();
      setBanner({
        kind: 'ok',
        text: t('administration:users.messages.matrixSavedOk'),
      });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: extractErrorMessage(err, t('administration:users.messages.errSaveMatrixGeneric')),
      });
    } finally {
      setIsSavingMatrix(false);
    }
  };

  return (
    <div className="space-y-4">
      {banner && (
        <StatusBanner
          kind={banner.kind}
          message={banner.text}
          onDismiss={() => setBanner(null)}
        />
      )}

      <RolePermissionsPanel
        users={users}
        matrix={matrix}
        savedMatrix={savedMatrix}
        matrixUpdatedAt={matrixUpdatedAt}
        isAdminSession={isAdminSession}
        isSavingMatrix={isSavingMatrix}
        isLoading={isLoading}
        headingAs="h1"
        onRefresh={() => void handleRefreshAll()}
        onChangeMatrix={setMatrix}
        onDiscardChanges={() => setMatrix(cloneMatrix(savedMatrix))}
        onResetDefaults={() => setMatrix(cloneMatrix(DEFAULT_ROLE_MATRIX))}
        onSaveMatrix={() => void handleSaveMatrix()}
      />
    </div>
  );
}
