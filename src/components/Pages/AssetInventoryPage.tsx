import UsageBar from '../Monitoring/UsageBar';
import { dnsServers, formatMiB, percent, utilization, volumeTotals } from '../../monitoring/metrics';
import type { ServerInfo } from '../../types/monitoring';
import React, { useState } from 'react';
import { useFirebaseData } from '../../hooks/useFirebaseData';
import { Server, Cpu, Network, Shield, CircuitBoard, ArrowLeft, Download, Pencil, Eye, FileText, Plus, X, Archive } from 'lucide-react';
import PageWrapper from './PageWrapper';
import { serverTimestamp } from 'firebase/database';
import { useAuth } from '../../hooks/useAuth';
import { canOperate } from '../../data/access';
import { assetChanges, saveAsset, systemFields, validKey } from '../../data/records';
import { database } from '../../config/firebase';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

// Utility to convert array of objects to CSV
function exportToCSV(data: Record<string, string>[], filename: string) {
  if (!data.length) return;
  const header = Object.keys(data[0]);
  const csv = [
    header.join(','),
    ...data.map(row => header.map(fieldName => JSON.stringify(row[fieldName] ?? '')).join(','))
  ].join('\r\n');

  const blob = new Blob([csv], { type: 'text/csv' });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.URL.revokeObjectURL(url);
}

const defaultEditFields = [
  { key: 'region', label: 'Region' },
  { key: 'status', label: 'Asset State' },
  { key: 'userName', label: 'User Name' },
  { key: 'department', label: 'Department Name' },
  { key: 'location', label: 'Location' },
] as const;

// Helper to get all custom fields (not in defaultEditFields)
function getCustomFields(info: AssetInfo) {
  return Object.entries(info || {})
    .filter(([k, value]) => typeof value === 'string' && !systemFields.has(k) &&
      !defaultEditFields.some(f => f.key === k))
    .map(([key, value]) => ({ key, value: String(value) }));
}

const createDefaultAssetForm = () => ({
  assetId: '',
  name: '',
  productName: '',
  productType: '',
  os: '',
  osVersion: '',
  serviceTag: '',
  assetState: '',
  region: '',
  userName: '',
  department: '',
  location: '',
});

const createFallbackServerInfo = (form: ReturnType<typeof createDefaultAssetForm>) => ({
  systemInfo: {
    basics: {
      hostname: form.name || form.assetId || 'Manual Asset',
      os: {
        name: form.os || 'Manual Entry',
        version: form.osVersion || '',
        architecture: 'N/A',
        uptime: 'N/A',
        kernel: '',
        lastBoot: '',
      },
      hardware: {
        model: form.productName || form.productType || 'Manual Asset',
        manufacturer: 'Manual Entry',
        biosVersion: '',
        serialNumber: form.serviceTag || form.assetId || 'N/A',
      },
    },
  },
  cpu: {
    hardware: {
      modelName: 'N/A',
      cores: 0,
      threads: 0,
      baseSpeed: 0,
      maxSpeed: 0,
    },
    usage: {
      overall: 0,
    },
  },
  memory: {
    physical: {
      used: undefined,
      total: undefined,
      free: undefined,
      available: undefined,
    },
  },
  storage: {
    volumes: [],
  },
  network: {
    connections: {
      established: 0,
      total: 0,
    },
    dns: {
      responseTime: 0,
    },
  },
  firewall: {
    domain: 'UNKNOWN',
    private: 'UNKNOWN',
    public: 'UNKNOWN',
  },
});

type AssetInfo = Record<string, unknown> & Partial<ReturnType<typeof createDefaultAssetForm>> & {
  revision?: number;
  archivedAt?: number;
  type?: string;
  status?: string;
};
type Asset = ReturnType<typeof buildAssetRecord>;

function buildAssetRecord(assetId: string, info: AssetInfo = {}, serverInfo?: ServerInfo, full?: { status?: string; region?: string }) {
  const derivedName = serverInfo?.systemInfo?.basics?.hostname || info?.name || '—';
  return {
    assetId,
    name: derivedName,
    productName: serverInfo?.systemInfo?.basics?.hardware?.model || info?.productName || info?.name || '—',
    productType: info?.type || serverInfo?.systemInfo?.basics?.hardware?.model || '—',
    os: serverInfo?.systemInfo?.basics?.os?.name || info?.os || '—',
    osVersion: serverInfo?.systemInfo?.basics?.os?.version || info?.osVersion || '',
    serviceTag: serverInfo?.systemInfo?.basics?.hardware?.serialNumber || info?.serviceTag || '—',
    assetState: info?.status || full?.status || '—',
    region: info?.region || full?.region || '—',
    userName: info?.userName || '—',
    department: info?.department || '—',
    location: info?.location || '—',
    info,
    serverInfo: serverInfo || createFallbackServerInfo({
      ...createDefaultAssetForm(),
      assetId,
      name: derivedName,
      productName: info?.productName || info?.name || '',
      productType: info?.type || '',
      os: info?.os || '',
      osVersion: info?.osVersion || '',
      serviceTag: info?.serviceTag || '',
      assetState: info?.status || '',
      region: info?.region || '',
      userName: info?.userName || '',
      department: info?.department || '',
      location: info?.location || '',
    }),
    isManual: !serverInfo,
  };
}

// PDF export utility
function exportToPDF(data: Record<string, string>[], filename: string) {
  if (!data.length) return;
  const doc = new jsPDF();
  const columns = [
    'Name', 'Product Name', 'Product Type', 'Operating System', 'Service Tag',
    'Asset State', 'Region', 'User Name', 'Department Name', 'Location'
  ];
  const rows = data.map(row => [
    row.Name,
    row['Product Name'],
    row['Product Type'],
    row['Operating System'],
    row['Service Tag'],
    row['Asset State'],
    row.Region,
    row['User Name'],
    row['Department Name'],
    row.Location
  ]);
  autoTable(doc, {
    head: [columns],
    body: rows,
    styles: { fontSize: 8 },
    headStyles: { fillColor: [41, 128, 185] },
    margin: { top: 20 },
  });
  doc.save(filename);
}

interface AssetInventoryPageProps {
  sidebarCollapsed?: boolean;
}

const AssetInventoryPage: React.FC<AssetInventoryPageProps> = ({ sidebarCollapsed }) => {
  const { user, role } = useAuth();
  const writable = canOperate(role);
  const { data, loading, error } = useFirebaseData(true);
  const [original, setOriginal] = useState<AssetInfo>({});
  const [saveError, setSaveError] = useState('');
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [editAssetId, setEditAssetId] = useState<string | null>(null);
  const [editFields, setEditFields] = useState<{ key: string; label: string; value: string }[]>([]);
  const [customFields, setCustomFields] = useState<{ key: string; value: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addAssetForm, setAddAssetForm] = useState(createDefaultAssetForm());
  const [addAssetError, setAddAssetError] = useState('');

  // Gather all assets from server-info
  const assetMap = new Map<string, Asset>();

  Object.values(data?.monitoring?.['server-info'] || {}).forEach(serverInfo => {
    const instanceId = serverInfo?.systemInfo?.basics?.hardware?.serialNumber ||
      serverInfo?.systemInfo?.basics?.hostname ||
      serverInfo?.instanceId;

    if (!instanceId) {
      return;
    }

    const info = data?.monitoring.info[instanceId];
    const full = data?.monitoring.full[instanceId]?.instance;
    assetMap.set(instanceId, buildAssetRecord(instanceId, info, serverInfo, full));
  });

  Object.entries(data?.monitoring?.info || {}).forEach(([assetId, info]) => {
    if (!assetMap.has(assetId)) {
      assetMap.set(assetId, buildAssetRecord(assetId, info));
    }
  });

  const assets = Array.from(assetMap.values()).filter(asset => !asset.info.archivedAt);

  // Find the selected asset's serverInfo
  const selectedAsset = assets.find(a => a.assetId === selectedAssetId);
  const editAsset = editAssetId ? assetMap.get(editAssetId) : undefined;

  // Export handler (CSV)
  const handleExport = () => {
    const exportData = assets.map(({ name, productName, productType, os, osVersion, serviceTag, assetState, region, userName, department, location }) => ({
      Name: name,
      'Product Name': productName,
      'Product Type': productType,
      'Operating System': os + (osVersion ? ' ' + osVersion : ''),
      'Service Tag': serviceTag,
      'Asset State': assetState,
      Region: region,
      'User Name': userName,
      'Department Name': department,
      Location: location,
    }));
    exportToCSV(exportData, 'asset_inventory.csv');
  };

  // Export handler (PDF)
  const handleExportPDF = () => {
    const exportData = assets.map(({ name, productName, productType, os, osVersion, serviceTag, assetState, region, userName, department, location }) => ({
      Name: name,
      'Product Name': productName,
      'Product Type': productType,
      'Operating System': os + (osVersion ? ' ' + osVersion : ''),
      'Service Tag': serviceTag,
      'Asset State': assetState,
      Region: region,
      'User Name': userName,
      'Department Name': department,
      Location: location,
    }));
    exportToPDF(exportData, 'asset_inventory.pdf');
  };

  // Edit handler (open edit page)
  const handleEdit = (asset: Asset) => {
    setSaveError('');
    setOriginal(asset.info);
    setEditAssetId(asset.assetId);
    setEditFields(defaultEditFields.map(f => ({ ...f, value: asset.info[f.key] || '' })));
    setCustomFields(getCustomFields(asset.info));
  };

  // Save handler
  const handleSave = async () => {
    if (!editAsset || !user || !writable || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const changes = assetChanges(original, [...editFields, ...customFields]);
      if (Object.keys(changes).length) {
        const expected = Object.keys(original).length ? original.revision ?? 0 : null;
        await saveAsset(database, editAsset.assetId, user.uid, expected, changes);
      }
      handleCancelEdit();
      setSelectedAssetId(null);
    } catch {
      setSaveError('Save failed. Check for invalid or duplicate fields, or reopen the asset if it changed. Your draft is preserved.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddAssetFieldChange = (field: keyof ReturnType<typeof createDefaultAssetForm>, value: string) => {
    setAddAssetForm(prev => ({ ...prev, [field]: value }));
  };

  const handleCloseAddModal = () => {
    setIsAddModalOpen(false);
    setAddAssetForm(createDefaultAssetForm());
    setAddAssetError('');
  };

  const handleAddAsset = async () => {
    const trimmedAssetId = addAssetForm.assetId.trim();
    const trimmedName = addAssetForm.name.trim();

    if (!trimmedAssetId || !trimmedName) {
      setAddAssetError('Asset ID and Asset Name are required.');
      return;
    }

    if (!user || !writable || saving) return;
    if (!validKey(trimmedAssetId)) {
      setAddAssetError('Enter a valid single asset ID without Firebase path characters.');
      return;
    }
    if (assetMap.has(trimmedAssetId)) {
      setAddAssetError('An asset with this Asset ID already exists.');
      return;
    }

    setSaving(true);
    setAddAssetError('');

    const payload = {
      name: trimmedName,
      type: addAssetForm.productType.trim(),
      os: addAssetForm.os.trim(),
      osVersion: addAssetForm.osVersion.trim(),
      serviceTag: addAssetForm.serviceTag.trim(),
      status: addAssetForm.assetState.trim(),
      region: addAssetForm.region.trim(),
      userName: addAssetForm.userName.trim(),
      department: addAssetForm.department.trim(),
      location: addAssetForm.location.trim(),
      productName: addAssetForm.productName.trim(),
      createdManually: true,
      createdAt: serverTimestamp(),
    };

    try {
      await saveAsset(database, trimmedAssetId, user.uid, null, payload);
      handleCloseAddModal();
    } catch {
      setAddAssetError('Could not create this asset. Check its ID and whether someone already created it.');
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = async (asset: Asset) => {
    if (!user || !writable || saving) return;
    if (!window.confirm(`Archive "${asset.assetId}"? This hides it from inventory and retains its monitoring history.`)) return;
    setSaving(true);
    setSaveError('');
    try {
      const expected = Object.keys(asset.info).length ? asset.info.revision ?? 0 : null;
      await saveAsset(database, asset.assetId, user.uid, expected, { archivedAt: serverTimestamp() });
      setSelectedAssetId(null);
    } catch {
      setSaveError('Archive failed. Review the latest asset details before trying again.');
    } finally {
      setSaving(false);
    }
  };

  // Add custom field
  const handleAddCustomField = () => {
    setCustomFields([...customFields, { key: '', value: '' }]);
  };

  // Remove custom field
  const handleRemoveCustomField = (idx: number) => {
    setCustomFields(customFields.filter((_, i) => i !== idx));
  };

  // Update custom field
  const handleCustomFieldChange = (idx: number, key: string, value: string) => {
    setCustomFields(customFields.map((f, i) => i === idx ? { ...f, [key]: value } : f));
  };

  // Cancel edit
  const handleCancelEdit = () => {
    setSaveError('');
    setEditAssetId(null);
    setEditFields([]);
    setCustomFields([]);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-12">
        <Server className="mx-auto h-12 w-12 text-gray-400" />
        <h3 className="mt-2 text-sm font-medium text-gray-900">Error loading asset inventory</h3>
        <p className="mt-1 text-sm text-gray-500">{error}</p>
      </div>
    );
  }

  // Edit page view
  if (editAssetId && editAsset) {
    const { serverInfo } = editAsset;
    const { systemInfo } = serverInfo;
    return (
      <PageWrapper title={`Edit Asset: ${editAsset.name || editAsset.assetId}`}>
        <button
          className="flex items-center gap-2 mb-4 text-blue-600 hover:text-blue-800 font-medium"
          onClick={handleCancelEdit}
        >
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <div className="bg-white/90 backdrop-blur-sm rounded-lg shadow-lg border border-gray-200/20 p-6 max-w-3xl mx-auto">
          <h3 className="text-lg font-semibold mb-4">Edit Asset Info</h3>
          {saveError && <p role="alert" className="text-red-700">{saveError}</p>}
          <form onSubmit={e => { e.preventDefault(); handleSave(); }}>
            {/* Editable fields */}
            {editFields.map((field, idx) => (
              <div key={field.key} className="mb-3">
                <label className="block text-sm font-medium text-gray-700 mb-1">{field.label}</label>
                <input
                  type="text"
                  className="w-full border border-gray-300 rounded px-3 py-2"
                  value={field.value}
                  onChange={e => setEditFields(editFields.map((f, i) => i === idx ? { ...f, value: e.target.value } : f))}
                />
              </div>
            ))}
            {/* Custom fields */}
            <div className="mb-2 flex items-center justify-between">
              <span className="font-medium text-sm">Custom Fields</span>
              <button type="button" className="text-blue-500 hover:underline text-sm" onClick={handleAddCustomField}>+ Add Field</button>
            </div>
            {customFields.map((field, idx) => (
              <div key={idx} className="flex gap-2 mb-2">
                <input
                  type="text"
                  className="border border-gray-300 rounded px-2 py-1 flex-1"
                  placeholder="Field Name"
                  value={field.key}
                  onChange={e => handleCustomFieldChange(idx, 'key', e.target.value)}
                />
                <input
                  type="text"
                  className="border border-gray-300 rounded px-2 py-1 flex-1"
                  placeholder="Value"
                  value={field.value}
                  onChange={e => handleCustomFieldChange(idx, 'value', e.target.value)}
                />
                <button type="button" className="text-red-500 hover:text-red-700" onClick={() => handleRemoveCustomField(idx)} title="Remove Field">&times;</button>
              </div>
            ))}
            {/* Read-only fields */}
            <div className="mt-6 mb-2 font-semibold text-gray-700">System Details (Read-only)</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <div>
                <div className="text-xs text-gray-500">Hostname</div>
                <div className="font-mono text-sm">{systemInfo.basics.hostname}</div>
              </div>
              <div>
                <div className="text-xs text-gray-500">OS</div>
                <div className="font-mono text-sm">{systemInfo.basics.os.name} {systemInfo.basics.os.version}</div>
              </div>
              <div>
                <div className="text-xs text-gray-500">Model</div>
                <div className="font-mono text-sm">{systemInfo.basics.hardware.model}</div>
              </div>
              <div>
                <div className="text-xs text-gray-500">Serial Number</div>
                <div className="font-mono text-sm">{systemInfo.basics.hardware.serialNumber}</div>
              </div>
              <div>
                <div className="text-xs text-gray-500">Architecture</div>
                <div className="font-mono text-sm">{systemInfo.basics.os.architecture}</div>
              </div>
              <div>
                <div className="text-xs text-gray-500">Uptime</div>
                <div className="font-mono text-sm">{systemInfo.basics.os.uptime}</div>
              </div>
            </div>
            <div className="mt-6 flex justify-between gap-2">
              <button type="button" className="px-4 py-2 rounded bg-gray-200 text-gray-700" onClick={handleCancelEdit}>Cancel</button>
              <button type="submit" className="px-4 py-2 rounded bg-blue-600 text-white hover:bg-blue-700" disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
            </div>
          </form>
        </div>
      </PageWrapper>
    );
  }

  // Detail view for selected asset
  if (selectedAssetId && selectedAsset) {
    const { serverInfo } = selectedAsset;
    const { systemInfo, cpu, memory, storage, network } = serverInfo;
    const volumes = storage?.volumes ?? [];
    const totalStorage = volumeTotals(volumes);
    const ramUsage = utilization(memory.physical.used, memory.physical.total);
    return (
      <PageWrapper title={`Asset: ${selectedAsset?.name || selectedAsset?.assetId}`}>
        <button
          className="flex items-center gap-2 mb-4 text-black bg-white  hover:text-blue-200 font-medium"
          onClick={() => setSelectedAssetId(null)}
        >
          <ArrowLeft className="w-7 h-4" /> Back...
        </button>
        <div className="bg-white/30 backdrop-blur-sm rounded-lg shadow-lg border border-gray-200/20">
          <div className="px-6 py-4 border-b border-gray-200/30">
            <div className="flex items-center space-x-3">
              <Server className="w-5 h-5 text-blue-500" />
              <h2 className="text-lg font-semibold text-black-400">{selectedAsset?.name || selectedAsset?.assetId}</h2>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100/80 text-green-800 backdrop-blur-sm">
                Active
              </span>
            </div>
          </div>

          <div className="px-6 py-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* System Information */}
              <div id="system-info-section" className="space-y-4">
                <h3 className="text-sm font-semibold text-black-450 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-blue-500" />
                  System Information
                </h3>
                <div className="bg-slate-50/80 backdrop-blur-sm rounded-lg p-4 space-y-3 shadow-sm">
                  <div>
                    <p className="text-sm text-slate-600">Operating System</p>
                    <p className="text-sm font-medium text-slate-800">{systemInfo.basics.os.name} {systemInfo.basics.os.version}</p>
                  </div>
                  <div>
                    <p className="text-sm text-slate-600">Hostname</p>
                    <p className="text-sm font-medium text-slate-800">{systemInfo.basics.hostname}</p>
                  </div>
                  <div>
                    <p className="text-sm text-slate-600">Architecture</p>
                    <p className="text-sm font-medium text-slate-800">{systemInfo.basics.os.architecture}</p>
                  </div>
                  <div>
                    <p className="text-sm text-slate-600">Uptime</p>
                    <p className="text-sm font-medium text-slate-800">{systemInfo.basics.os.uptime}</p>
                  </div>
                  {/* Unique EC2 field: Kernel */}
                  {systemInfo.basics.os.kernel && (
                    <div>
                      <p className="text-sm text-slate-600">Kernel</p>
                      <p className="text-sm font-medium text-slate-800">{systemInfo.basics.os.kernel}</p>
                    </div>
                  )}
                  {/* Unique EC2 field: Last Boot */}
                  {systemInfo.basics.os.lastBoot && (
                    <div>
                      <p className="text-sm text-slate-600">Last Boot</p>
                      <p className="text-sm font-medium text-slate-800">{systemInfo.basics.os.lastBoot}</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Hardware Information */}
              <div id="hardware-info-section" className="space-y-4">
                <h3 className="text-sm font-semibold text-black-450 flex items-center gap-2">
                  <CircuitBoard className="w-4 h-4 text-blue-500" />
                  Hardware Information
                </h3>
                <div className="bg-slate-50/80 backdrop-blur-sm rounded-lg p-4 space-y-3 shadow-sm">
                  <div>
                    <p className="text-sm text-slate-600">Model</p>
                    <p className="text-sm font-medium text-slate-800">{systemInfo.basics.hardware.model}</p>
                  </div>
                  <div>
                    <p className="text-sm text-slate-600">Manufacturer</p>
                    <p className="text-sm font-medium text-slate-800">{systemInfo.basics.hardware.manufacturer}</p>
                  </div>
                  {/* Unique EC2 field: BIOS Version */}
                  {systemInfo.basics.hardware.biosVersion && (
                    <div>
                      <p className="text-sm text-slate-600">BIOS Version</p>
                      <p className="text-sm font-medium text-slate-800">{systemInfo.basics.hardware.biosVersion}</p>
                    </div>
                  )}
                  <div>
                    <p className="text-sm text-slate-600">Serial Number</p>
                    <p className="text-sm font-medium text-slate-800">{systemInfo.basics.hardware.serialNumber}</p>
                  </div>
                </div>
              </div>

              {/* Unique EC2 field: Firewall Status */}
            {/* Firewall Status */}
            <div id="firewall-status-section" className="bg-slate-50/80 backdrop-blur-sm p-4 rounded-lg shadow-sm flex flex-col items-start">
              <h3 className="text-sm font-semibold text-slate-800 mb-4">Firewall Status</h3>
              <div className="flex flex-wrap gap-3">
                <span className={`px-3 py-1 rounded-full text-xs font-semibold shadow-sm ${serverInfo.firewall.domain === 'ON' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>Domain: {serverInfo.firewall.domain}</span>
                <span className={`px-3 py-1 rounded-full text-xs font-semibold shadow-sm ${serverInfo.firewall.private === 'ON' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>Private: {serverInfo.firewall.private}</span>
                <span className={`px-3 py-1 rounded-full text-xs font-semibold shadow-sm ${serverInfo.firewall.public === 'ON' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>Public: {serverInfo.firewall.public}</span>
              </div>
            </div>

              {/* CPU Information */}
              <div id="cpu-info-section" className="space-y-4">
                <h3 className="text-sm font-semibold text-black-450 flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-blue-500" />
                  CPU Information
                </h3>
                <div className="bg-slate-50/80 backdrop-blur-sm rounded-lg p-4 space-y-3 shadow-sm">
                  <div>
                    <p className="text-sm text-slate-600">Model</p>
                    <p className="text-sm font-medium text-slate-800">{cpu.hardware.modelName}</p>
                  </div>
                  <div>
                    <p className="text-sm text-slate-600">Cores / Threads</p>
                    <p className="text-sm font-medium text-slate-800">{cpu.hardware.cores} cores / {cpu.hardware.threads} threads</p>
                  </div>
                  <div>
                    <p className="text-sm text-slate-600">Current Usage</p>
                    <p className="text-sm font-medium text-slate-800">{percent(cpu.usage.overall)}</p>
                  </div>
                  <div>
                    <p className="text-sm text-slate-600">Base / Max Speed</p>
                    <p className="text-sm font-medium text-slate-800">{cpu.hardware.baseSpeed} / {cpu.hardware.maxSpeed} MHz</p>
                  </div>
                </div>
              </div>

              {/* Memory Information */}
              <div id="memory-info-section" className="space-y-4">
                <h3 className="text-sm font-semibold text-black-450 flex items-center gap-2">
                  <CircuitBoard className="w-4 h-4 text-blue-500" />
                  Memory Information
                </h3>
                <div className="bg-slate-50/80 backdrop-blur-sm rounded-lg p-4 space-y-3 shadow-sm">
                  <div>
                    <p className="text-sm text-slate-600">Used Memory</p>
                    <p className="text-sm font-medium text-slate-800">
                      {formatMiB(memory.physical.used)}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-slate-600">Available Memory</p>
                    <p className="text-sm font-medium text-slate-800">
                      {formatMiB(memory.physical.available)}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-slate-600">Free Memory</p>
                    <p className="text-sm font-medium text-slate-800">
                      {formatMiB(memory.physical.free)}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-slate-600">Total Memory</p>
                    <p className="text-sm font-medium text-slate-800">
                      {formatMiB(memory.physical.total)}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-slate-600">Usage</p>
                    <p className="text-sm font-medium text-slate-800">
                      {percent(ramUsage)}
                    </p>
                  </div>
                </div>
              </div>
            {/* Storage Details */}
            <div id="storage-volumes-section" className="bg-slate-50/80 backdrop-blur-sm p-4 rounded-lg shadow-sm">
              <h3 className="text-sm font-semibold text-slate-800 mb-4">Storage Details</h3>
              <div className="space-y-4">
                {!volumes.length && <p className="text-sm text-slate-600">No volume readings reported.</p>}
                {volumes.map((volume, index) => (
                  <div key={index} className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-slate-800">{volume.mountPoint}</span>
                      <span className={`text-xs px-2 py-1 rounded-full backdrop-blur-sm ${
                        volume.smart?.status === 'OK' ? 'bg-green-100/80 text-green-800' : 'bg-slate-100 text-slate-600'
                      }`}>
                        {volume.smart?.status || 'Unknown'}
                      </span>
                    </div>
                    <div className="text-sm text-slate-600">
                      {formatMiB(volume.size.used)} used of {formatMiB(volume.size.total)}
                    </div>
                    <UsageBar label={volume.mountPoint} value={utilization(volume.size.used, volume.size.total)} />
                  </div>
                ))}
              </div>
            </div>
          {/* Resource Usage */}
          <div id="monitoring-section" className="bg-slate-50/80 backdrop-blur-sm p-4 rounded-lg shadow-sm md col-span-2">
              <h3 className="text-sm font-semibold text-slate-800 mb-4">Resource Usage</h3>
              <div className="space-y-3 text-sm text-slate-600">
                <div>CPU Usage<UsageBar label="CPU" value={cpu.usage.overall} /></div>
                <div>Memory Usage<UsageBar label="Memory" value={ramUsage} /></div>
                <div>Storage Usage<UsageBar label="Storage" value={utilization(totalStorage?.used, totalStorage?.total)} /></div>
              </div>
           </div>

              {/* Network Information */}
              <div id="network-info-section" className="space-y-4 md:col-span-2">
                <h3 className="text-sm font-semibold text-black-450 flex items-center gap-2">
                  <Network className="w-4 h-4 text-blue-500" />
                  Network Information
                </h3>
                <div className="bg-slate-50/80 backdrop-blur-sm rounded-lg p-4 shadow-sm">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <p className="text-sm text-slate-600">Active Connections</p>
                      <p className="text-sm font-medium text-slate-800">{network.connections.established}</p>
                    </div>
                    <div>
                      <p className="text-sm text-slate-600">Total Connections</p>
                      <p className="text-sm font-medium text-slate-800">{network.connections.total}</p>
                    </div>
                    <div>
                      <p className="text-sm text-slate-600">DNS Servers</p>
                      <p className="text-sm font-medium text-slate-800">{dnsServers(network.dns)}</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </PageWrapper>
    );
  }

  // List view (Grid/Table)
  return (
    <PageWrapper title="Asset Inventory" sidebarCollapsed={sidebarCollapsed}>
      <div className="bg-white/90 backdrop-blur-sm rounded-lg shadow-lg border border-gray-200/20 p-4">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-black-400">Assets ({assets.length})</h2>
          <div className="flex gap-2">
            <button
              className="flex items-center gap-2 px-3 py-2 bg-blue-500 text-white rounded hover:bg-blue-600 transition"
              onClick={handleExport}
              title="Export as CSV"
            >
              <Download className="w-5 h-5" />
              <span className="hidden sm:inline">Export CSV</span>
            </button>
            <button
              className="flex items-center gap-2 px-3 py-2 bg-green-600 text-white rounded hover:bg-green-700 transition"
              onClick={handleExportPDF}
              title="Export as PDF"
            >
              <FileText className="w-5 h-5" />
              <span className="hidden sm:inline">Export PDF</span>
            </button>
            {writable && <button
              className="flex items-center gap-2 px-3 py-2 bg-violet-600 text-white rounded hover:bg-violet-700 transition"
              onClick={() => setIsAddModalOpen(true)}
              title="Add Asset"
            >
              <Plus className="w-5 h-5" />
              <span className="hidden sm:inline">Add Asset</span>
            </button>}
          </div>
        </div>
        {saveError && <p role="alert" className="text-red-700">{saveError}</p>}
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Name</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Product Name</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Product Type</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Operating System</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Service Tag</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Asset State</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Region</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">User Name</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Department Name</th>
                <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Location</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {assets.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-6 text-center text-gray-500">No assets found</td>
                </tr>
              ) : (
                assets.map(asset => (
                  <tr key={asset.assetId} className="hover:bg-gray-100 transition group">
                    <td className="px-4 py-2 font-medium text-slate-800">{asset.name}</td>
                    <td className="px-4 py-2">{asset.productName}</td>
                    <td className="px-4 py-2">{asset.productType}</td>
                    <td className="px-4 py-2">{asset.os} {asset.osVersion}</td>
                    <td className="px-4 py-2">{asset.serviceTag}</td>
                    <td className="px-4 py-2">{asset.assetState}</td>
                    <td className="px-4 py-2">{asset.region}</td>
                    <td className="px-4 py-2">{asset.userName}</td>
                    <td className="px-4 py-2">{asset.department}</td>
                    <td className="px-4 py-2">{asset.location}</td>
                    <td className="px-4 py-2 text-right flex gap-2">
                      <button
                        className="text-blue-500 hover:text-blue-700"
                        onClick={e => { e.stopPropagation(); setSelectedAssetId(asset.assetId); }}
                        title="View Details"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      {writable && <>
                      <button
                        className="text-blue-500 hover:text-blue-700"
                        onClick={e => { e.stopPropagation(); handleEdit(asset); }}
                        title="Edit Asset"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        className="text-red-500 hover:text-red-700 disabled:opacity-50"
                        onClick={e => { e.stopPropagation(); handleArchive(asset); }}
                        title="Archive Asset"
                        disabled={saving}
                      >
                        <Archive className="w-4 h-4" />
                      </button>
                      </>}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {isAddModalOpen && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 px-4">
          <div className="w-full max-w-3xl rounded-xl bg-white shadow-2xl border border-gray-200">
            <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
              <div>
                <h3 className="text-xl font-semibold text-slate-900">Add New Asset</h3>
                <p className="text-sm text-slate-500">Enter the asset details that an admin wants to track manually.</p>
              </div>
              <button
                type="button"
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                onClick={handleCloseAddModal}
                aria-label="Close add asset popup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Asset ID</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: LAP-DEL-001"
                    value={addAssetForm.assetId}
                    onChange={(e) => handleAddAssetFieldChange('assetId', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Asset Name</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: Rahul Laptop"
                    value={addAssetForm.name}
                    onChange={(e) => handleAddAssetFieldChange('name', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Product Name</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: Dell Latitude 5440"
                    value={addAssetForm.productName}
                    onChange={(e) => handleAddAssetFieldChange('productName', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Product Type</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: Laptop, Server, Router"
                    value={addAssetForm.productType}
                    onChange={(e) => handleAddAssetFieldChange('productType', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Operating System</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: Windows 11"
                    value={addAssetForm.os}
                    onChange={(e) => handleAddAssetFieldChange('os', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">OS Version</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: 23H2"
                    value={addAssetForm.osVersion}
                    onChange={(e) => handleAddAssetFieldChange('osVersion', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Service Tag</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: ST-0001"
                    value={addAssetForm.serviceTag}
                    onChange={(e) => handleAddAssetFieldChange('serviceTag', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Asset State</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: In Use"
                    value={addAssetForm.assetState}
                    onChange={(e) => handleAddAssetFieldChange('assetState', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Region</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: Mumbai"
                    value={addAssetForm.region}
                    onChange={(e) => handleAddAssetFieldChange('region', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">User Name</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: Rahul Upadhyay"
                    value={addAssetForm.userName}
                    onChange={(e) => handleAddAssetFieldChange('userName', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Department Name</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: IT Infrastructure"
                    value={addAssetForm.department}
                    onChange={(e) => handleAddAssetFieldChange('department', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Location</label>
                  <input
                    type="text"
                    className="w-full rounded border border-gray-300 px-3 py-2"
                    placeholder="Ex: Head Office"
                    value={addAssetForm.location}
                    onChange={(e) => handleAddAssetFieldChange('location', e.target.value)}
                  />
                </div>
              </div>

              {addAssetError && (
                <div className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                  {addAssetError}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-3 border-t border-gray-200 px-6 py-4">
              <button
                type="button"
                className="rounded bg-gray-200 px-4 py-2 text-gray-700 hover:bg-gray-300"
                onClick={handleCloseAddModal}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded bg-violet-600 px-4 py-2 text-white hover:bg-violet-700 disabled:opacity-60"
                onClick={handleAddAsset}
                disabled={saving}
              >
                {saving ? 'Adding...' : 'Add Asset'}
              </button>
            </div>
          </div>
        </div>
      )}
    </PageWrapper>
  );
};

export default AssetInventoryPage; 
