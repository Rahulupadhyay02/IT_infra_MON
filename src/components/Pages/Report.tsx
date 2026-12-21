import React, { useState, useEffect } from 'react';
import PageWrapper from './PageWrapper';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import html2canvas from 'html2canvas';
import { useFleet } from '../../hooks/useFleet';
import { useFirebaseData } from '../../hooks/useFirebaseData';
import type { jsPDF as JsPDFType } from 'jspdf';

// Import all necessary components
import CPUMetrics from '../Monitoring/CPUMetrics';
import MemoryMetrics from '../Monitoring/MemoryMetrics';
import { BarChart, Bar, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';

// --- HELPER FUNCTIONS ---
function flattenObject(obj: object, prefix = ''): Record<string, string> {
    return Object.entries(obj).reduce<Record<string, string>>((acc, [k, value]: [string, unknown]) => {
        const pre = prefix.length ? prefix + '.' : '';
        const key = pre + k;
        if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
            Object.assign(acc, flattenObject(value, key));
        } else if (Array.isArray(value)) {
            acc[key] = `[${value.length} items]`;
        } else {
            acc[key] = String(value ?? '');
        }
        return acc;
    }, {});
}

async function addSectionToPDF(doc: JsPDFType, sectionId: string, title: string) {
    const section = document.getElementById(sectionId);
    if (!section) return;

    const canvas = await html2canvas(section, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        windowWidth: section.scrollWidth,
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginX = 14;
    const topMargin = 20;
    const bottomMargin = 15;
    const titleGap = 8;
    const sectionWidth = pageWidth - (marginX * 2);
    const firstPageImageTop = topMargin + titleGap;
    const firstPageAvailableHeight = pageHeight - firstPageImageTop - bottomMargin;
    const followingPageTop = 15;
    const followingPageAvailableHeight = pageHeight - followingPageTop - bottomMargin;
    const scaleRatio = sectionWidth / canvas.width;
    const firstPageSliceHeightPx = Math.max(1, Math.floor(firstPageAvailableHeight / scaleRatio));
    const followingPageSliceHeightPx = Math.max(1, Math.floor(followingPageAvailableHeight / scaleRatio));

    let currentOffsetPx = 0;
    let isFirstSlice = true;

    while (currentOffsetPx < canvas.height) {
        const sliceHeightPx = Math.min(
            isFirstSlice ? firstPageSliceHeightPx : followingPageSliceHeightPx,
            canvas.height - currentOffsetPx
        );

        const sliceCanvas = document.createElement('canvas');
        sliceCanvas.width = canvas.width;
        sliceCanvas.height = sliceHeightPx;

        const sliceContext = sliceCanvas.getContext('2d');
        if (!sliceContext) {
            return;
        }

        sliceContext.fillStyle = '#ffffff';
        sliceContext.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
        sliceContext.drawImage(
            canvas,
            0,
            currentOffsetPx,
            canvas.width,
            sliceHeightPx,
            0,
            0,
            canvas.width,
            sliceHeightPx
        );

        const imageTop = isFirstSlice ? firstPageImageTop : followingPageTop;
        const renderedHeight = sliceHeightPx * scaleRatio;

        if (isFirstSlice) {
            doc.setFontSize(16);
            doc.setTextColor(0, 0, 0);
            doc.text(title, marginX, topMargin);
        } else {
            doc.addPage();
        }

        const sliceData = sliceCanvas.toDataURL('image/png', 1.0);
        doc.addImage(sliceData, 'PNG', marginX, imageTop, sectionWidth, renderedHeight, undefined, 'FAST');

        currentOffsetPx += sliceHeightPx;
        isFirstSlice = false;
    }
}

// --- REACT COMPONENT ---
interface ReportPageProps {
  sidebarCollapsed?: boolean;
}

const Report: React.FC<ReportPageProps> = ({ sidebarCollapsed }) => {
    const { host } = useFleet();
    const { data, history } = useFirebaseData();
    const [downloading, setDownloading] = useState<string | null>(null);
    const [exportingSystemId, setExportingSystemId] = useState<string | null>(null);

    const systems = React.useMemo(() =>
        Object.values(data?.monitoring?.['server-info'] || {}).map(serverInfo => ({
            id: serverInfo?.systemInfo?.basics?.hardware?.serialNumber || serverInfo?.instanceId || host?.id || 'N/A',
            name: serverInfo?.systemInfo?.basics?.hostname || 'Unknown System',
            fullDetails: serverInfo,
        })).filter(system => system.id !== 'N/A'),
    [data, host?.id]);

    useEffect(() => {
        if (!exportingSystemId) return;

        const system = systems.find(s => s.id === exportingSystemId);
        if (!system) {
            setDownloading(null);
            setExportingSystemId(null);
            return;
        }
        let cancelled = false;

        const generatePdf = async () => {
            await new Promise(res => setTimeout(res, 1200));

            if (cancelled) return;
            const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
            doc.text(`${system.name} - Full Report`, 14, 20);
            autoTable(doc, {
                startY: 25,
                head: [['Field', 'Value']],
                body: Object.entries(flattenObject(system.fullDetails || {})),
            });
            
            // Capture all sections sequentially onto new pages for clarity
            doc.addPage();
            await addSectionToPDF(doc, 'sh-cpu-metrics', 'System Health: CPU');

            doc.addPage();
            await addSectionToPDF(doc, 'sh-memory-metrics', 'System Health: Memory');

            doc.addPage();
            await addSectionToPDF(doc, 'cw-cpu-utilization', 'CloudWatch: CPU Utilization');

            doc.addPage();
            await addSectionToPDF(doc, 'cw-memory-usage', 'CloudWatch: Memory Usage');

            if (cancelled) return;
            doc.save(`${system.name.replace(/\s+/g, '_')}_full_report.pdf`);
            
            setDownloading(null);
            setExportingSystemId(null);
        };

        void generatePdf();
        return () => { cancelled = true; };
    }, [exportingSystemId, systems]);

    const handleExportClick = (system: (typeof systems)[number]) => {
        setDownloading(system.id);
        setExportingSystemId(system.id);
    };

    const systemForExport = systems.find(s => s.id === exportingSystemId);
    const metricsData = React.useMemo(() => [...history].reverse().map(sample => ({
        name: new Date(sample.timestamp).toLocaleTimeString(),
        cpu: sample.cpu.usage.overall,
        memory: 100 * sample.memory.physical.used / sample.memory.physical.total,
    })), [history]);

    return (
        <PageWrapper title="System Reports" sidebarCollapsed={sidebarCollapsed}>
            <style>{`
                .pdf-export-container {
                    position: fixed;
                    left: -9999px; /* Keep it off-screen */
                    top: 0;
                    width: 1100px; /* A fixed, predictable width */
                    background: #ffffff;
                    padding: 15px;
                }
                .export-section {
                    background: #ffffff;
                    padding: 20px;
                    margin-bottom: 20px; /* Add space between components */
                    border: 1px solid #eee; /* Optional: helps visualize boundaries */
                }
                .export-section h3 {
                    font-size: 22px;
                    font-weight: bold;
                    margin-bottom: 15px;
                }
                .pdf-export-container,
                .pdf-export-container * {
                    animation: none !important;
                    transition: none !important;
                    opacity: 1 !important;
                    transform: none !important;
                }
            `}</style>
            
            <div className="max-w-4xl mx-auto p-8">
                {/* Visible UI */}
                <h2 className="text-xl font-semibold mb-6">System Reports</h2>
                <table className="min-w-full">
                    <thead className="bg-gray-50"><tr><th className="p-2 text-left">System Name</th><th className="p-2 text-left">Actions</th></tr></thead>
                    <tbody>
                        {systems.map(system => (
                            <tr key={system.id}>
                                <td className="p-2 font-medium">{system.name}</td>
                                <td className="p-2">
                                    <button onClick={() => handleExportClick(system)} disabled={!!downloading}>
                                        {downloading === system.id ? 'Exporting...' : 'Export Report'}
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* Hidden container for PDF rendering */}
            {exportingSystemId && systemForExport && (
                <div className="pdf-export-container">
                    <div id="sh-cpu-metrics" className="export-section">
                        <CPUMetrics data={systemForExport.fullDetails.cpu} instanceId={systemForExport.id} exportMode />
                    </div>
                    <div id="sh-memory-metrics" className="export-section">
                        <MemoryMetrics data={systemForExport.fullDetails.memory.physical} swap={systemForExport.fullDetails.memory.swap} virtualMemory={systemForExport.fullDetails.memory.virtualMemory} instanceId={systemForExport.id} exportMode />
                    </div>
                    <div id="cw-cpu-utilization" className="export-section">
                        <ResponsiveContainer width="100%" height={350}><BarChart data={metricsData}><CartesianGrid /><XAxis dataKey="name" /><YAxis /><Tooltip /><Bar dataKey="cpu" fill="#8884d8" isAnimationActive={false} /></BarChart></ResponsiveContainer>
                    </div>
                    <div id="cw-memory-usage" className="export-section">
                        <ResponsiveContainer width="100%" height={350}><AreaChart data={metricsData}><CartesianGrid /><XAxis dataKey="name" /><YAxis /><Tooltip /><Area type="monotone" dataKey="memory" fill="#82ca9d" stroke="#82ca9d" isAnimationActive={false} /></AreaChart></ResponsiveContainer>
                    </div>
                </div>
            )}
        </PageWrapper>
    );
};

export default Report;
