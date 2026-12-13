import { Cpu, RotateCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { PlcCatalogProfile } from '../../types/pipeline';
import { Button, SlideOverDrawer } from '../ui';

interface WorkbenchSchemaDrawerProps {
  open: boolean;
  catalogProfiles: PlcCatalogProfile[];
  selectedPlcTypes: string[];
  availableFields: string[];
  visibleColumns: string[];
  isSimulating: boolean;
  canControlSimulation: boolean;
  onClose: () => void;
  onOpenPlcCatalog: () => void;
  onApplyAndRestart: () => void;
  onClearMix: () => void;
  onTogglePlcInMix: (typeId: string) => void;
  onSelectAllFields: () => void;
  onResetDefaultFields: () => void;
  onToggleOutputField: (field: string) => void;
}

export function WorkbenchSchemaDrawer({
  open,
  catalogProfiles,
  selectedPlcTypes,
  availableFields,
  visibleColumns,
  isSimulating,
  canControlSimulation,
  onClose,
  onOpenPlcCatalog,
  onApplyAndRestart,
  onClearMix,
  onTogglePlcInMix,
  onSelectAllFields,
  onResetDefaultFields,
  onToggleOutputField,
}: WorkbenchSchemaDrawerProps) {
  const { t } = useTranslation(['operations', 'common']);

  return (
    <SlideOverDrawer
      open={open}
      onClose={onClose}
      title={t('operations:workbench.drawer.title')}
      subtitle={t('operations:workbench.drawer.subtitle')}
      size="lg"
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            className="sm:mr-auto"
            onClick={() => {
              onClose();
              onOpenPlcCatalog();
            }}
          >
            <Cpu className="w-3.5 h-3.5" />
            {t('operations:workbench.drawer.openFullCatalog')}
          </Button>
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t('common:actions.close')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            fullWidthMobile
            disabled={isSimulating || !canControlSimulation}
            onClick={() => {
              onClose();
              onApplyAndRestart();
            }}
          >
            <RotateCw className="w-3.5 h-3.5" />
            {t('operations:workbench.applyAndRestart')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900">
              {t('operations:workbench.drawer.customMixHeading', { count: selectedPlcTypes.length })}
            </h3>
            {selectedPlcTypes.length > 0 && (
              <button
                type="button"
                onClick={onClearMix}
                className="text-[11px] text-slate-600 hover:underline cursor-pointer"
              >
                {t('operations:workbench.drawer.clearMix')}
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-600">
            {t('operations:workbench.drawer.customMixHint')}
          </p>
          <div className="border border-hairline rounded-md divide-y divide-hairline max-h-60 overflow-y-auto">
            {catalogProfiles.map((p) => {
              const checked = selectedPlcTypes.includes(p.typeId);
              return (
                <label
                  key={p.typeId}
                  className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-slate-50 cursor-pointer text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onTogglePlcInMix(p.typeId)}
                      className="rounded border-slate-300 accent-brand"
                    />
                    <div className="min-w-0">
                      <div className="font-mono font-medium text-slate-900 truncate">{p.typeId}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {p.label} · {p.domain}
                      </div>
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">
                    {p.primaryKey} ({p.primaryUnit})
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 pt-3 border-t border-hairline">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900">
              {t('operations:workbench.drawer.visibleColsHeading', {
                visible: visibleColumns.length,
                total: availableFields.length,
              })}
            </h3>
            <div className="flex items-center gap-3 text-[11px]">
              <button
                type="button"
                onClick={onSelectAllFields}
                className="erp-table-cue font-medium hover:underline cursor-pointer"
              >
                {t('operations:workbench.drawer.selectAll')}
              </button>
              <button
                type="button"
                onClick={onResetDefaultFields}
                className="text-slate-600 hover:underline cursor-pointer"
              >
                {t('operations:workbench.drawer.resetDefault')}
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {availableFields.map((field) => {
              const active = visibleColumns.includes(field);
              return (
                <button
                  key={field}
                  type="button"
                  onClick={() => onToggleOutputField(field)}
                  className={`h-8 px-2.5 text-[11px] font-mono border rounded transition-colors cursor-pointer ${
                    active
                      ? 'bg-brand text-white border-brand'
                      : 'bg-surface text-slate-700 border-hairline-strong hover:bg-[#f4f6f9]'
                  }`}
                >
                  {field}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </SlideOverDrawer>
  );
}
