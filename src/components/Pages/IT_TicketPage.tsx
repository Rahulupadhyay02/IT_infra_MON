import React, { useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useTickets } from '../../hooks/useTickets';
import { database } from '../../config/firebase';
import { canSupport } from '../../data/access';
import { replies, replyToTicket, type Ticket } from '../../data/records';

const IT_TicketPage: React.FC = () => {
  const { user, role, loading: authLoading } = useAuth();
  const { tickets, ticketsLoading, readError } = useTickets('helpdesk');
  const [statusUpdating, setStatusUpdating] = useState<string | null>(null);
  const [comment, setComment] = useState<{ [id: string]: string }>({});
  const [newStatus, setNewStatus] = useState<Record<string, { status: string; revision: number }>>({});
  const [feedback, setFeedback] = useState('');

  const handleUpdate = async (ticket: Ticket) => {
    if (!user || statusUpdating) return;
    setStatusUpdating(ticket.id);
    setFeedback('');
    try {
      await replyToTicket(database, ticket, user.uid, comment[ticket.id] ?? '', newStatus[ticket.id]);
      setComment(prev => ({ ...prev, [ticket.id]: '' }));
      setNewStatus(prev => {
        const next = { ...prev };
        delete next[ticket.id];
        return next;
      });
    } catch {
      setFeedback('Could not save. Check the current status and reselect it if needed. Your reply is still here.');
    } finally {
      setStatusUpdating(null);
    }
  };

  if (authLoading) {
    return null;
  }

  if (!canSupport(role)) {
    return <div className="text-center text-red-600">Access denied. Only IT helpdesk can view this page.</div>;
  }

  return (
    <div className="max-w-5xl mx-auto mt-12 bg-white/90 rounded-lg shadow-lg p-8 border border-blue-100">
      <h2 className="text-xl font-bold mb-4 text-blue-900">All Tickets (IT Helpdesk)</h2>
      {feedback && <p role="alert" className="bg-white text-red-700 p-3">{feedback}</p>}
      {readError ? <p role="alert">Unable to load tickets. Check your access and reconnect.</p> : ticketsLoading ? (
        <div className="flex items-center justify-center h-24">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
        </div>
      ) : tickets.length === 0 ? (
        <div className="text-center text-gray-500">No tickets found.</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {tickets.map(ticket => (
            <div key={ticket.id} className="bg-slate-50/80 backdrop-blur-sm rounded-lg p-6 shadow-sm border border-gray-200 flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <div className="text-lg font-bold text-blue-900">{ticket.title}</div>
                <div className="whitespace-pre-line break-words bg-white rounded p-2 border border-slate-200 text-slate-800">
                  {ticket.description}
                </div>
              </div>
              <div className="flex flex-wrap gap-4 items-center mt-2">
                <div>
                  <span className="text-xs font-semibold text-gray-500">Status:</span>
                  <select
                    disabled={statusUpdating === ticket.id}
                    value={newStatus[ticket.id]?.status || ticket.status}
                    onChange={e => {
                      const status = e.target.value;
                      setNewStatus(s => ({ ...s, [ticket.id]: { status, revision: ticket.statusRevision ?? 0 } }));
                    }}
                    className="ml-2 border rounded px-2 py-1"
                  >
                    <option value="Open">Open</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Resolved">Resolved</option>
                    <option value="Closed">Closed</option>
                  </select>
                </div>
                <div className="flex-1 min-w-[120px] max-w-xs w-full">
                  <span className="text-xs font-semibold text-gray-500">Comment:</span>
                  <textarea
                    className="ml-2 border rounded px-2 py-1 w-full min-h-[56px] resize-y focus:outline-none focus:ring-2 focus:ring-blue-200 transition-all"
                    placeholder="Add comment"
                    disabled={statusUpdating === ticket.id}
                    maxLength={10000}
                    value={comment[ticket.id] || ''}
                    onChange={e => setComment(c => ({ ...c, [ticket.id]: e.target.value }))}
                    rows={3}
                  />
                </div>
                <button
                  onClick={() => handleUpdate(ticket)}
                  disabled={!!statusUpdating || (!comment[ticket.id]?.trim() && (newStatus[ticket.id]?.status ?? ticket.status) === ticket.status)}
                  className="ml-auto px-4 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 border border-blue-200"
                >
                  {statusUpdating === ticket.id ? 'Updating...' : 'Submit'}
                </button>
              </div>
              {/* Comment history */}
              {replies(ticket).length > 0 && (
                <div className="mt-3 bg-slate-100 rounded p-2 border border-slate-200">
                  <div className="font-semibold text-xs text-slate-700 mb-1">Comment History:</div>
                  <ul className="space-y-1">
                    {replies(ticket).map(([id, c]) => (
                      <li key={id} className="text-xs text-slate-700 flex flex-col md:flex-row md:items-center gap-1 md:gap-2">
                        <span className="font-semibold">{c.author}</span>
                        <span className="text-slate-500">[{c.status}]</span>
                        <span className="">{c.text}</span>
                        <span className="text-slate-400">{new Date(c.createdAt).toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex flex-wrap gap-4 text-xs text-slate-600 mt-2">
                <div><span className="font-semibold">Created By:</span> {ticket.creatorUid}</div>
                <div><span className="font-semibold">Created At:</span> {ticket.createdAt ? new Date(ticket.createdAt).toLocaleString() : '—'}</div>
                <div><span className="font-semibold">Last Updated:</span> {ticket.updatedAt ? new Date(ticket.updatedAt).toLocaleString() : '—'}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default IT_TicketPage; 