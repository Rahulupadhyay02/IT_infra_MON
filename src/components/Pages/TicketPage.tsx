import React, { useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useTickets } from '../../hooks/useTickets';
import { database } from '../../config/firebase';
import { ref, push, serverTimestamp, update } from 'firebase/database';
import { replies, type Ticket } from '../../data/records';

const TicketPage: React.FC = () => {
  const { user, loading: authLoading } = useAuth();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { tickets, ticketsLoading, readError } = useTickets('mine');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editSubmitting, setEditSubmitting] = useState(false);

  const [editRevision, setEditRevision] = useState(0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      if (!user) throw new Error('Not authenticated');
      const ticketsRef = ref(database, 'tickets');
      await push(ticketsRef, {
        title,
        description,
        status: 'Open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        creatorUid: user.uid,
      });
      setTitle('');
      setDescription('');
      setFeedback('Ticket submitted successfully!');
    } catch (err) {
      console.error('Ticket submission error:', err);
      setFeedback('Failed to submit ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (ticket: Ticket) => {
    setEditingId(ticket.id);
    setEditRevision(ticket.revision ?? 0);
    setFeedback(null);
    setEditTitle(ticket.title);
    setEditDescription(ticket.description);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId) return;
    setEditSubmitting(true);
    try {
      const ticketRef = ref(database, `tickets/${editingId}`);
      await update(ticketRef, {
        revision: editRevision + 1,
        title: editTitle,
        description: editDescription,
        updatedAt: serverTimestamp(),
      });
      setEditingId(null);
      setEditTitle('');
      setEditDescription('');
      setFeedback('Ticket updated.');
    } catch {
      setFeedback('Could not save. The ticket may have changed. Copy your draft before reopening it.');
    } finally {
      setEditSubmitting(false);
    }
  };

  if (authLoading) return null;
  if (!user) {
    return <div className="text-center text-red-600">Please sign in to raise and track tickets.</div>;
  }
  return (
    <div className="max-w-2xl mx-auto mt-12 bg-white/90 rounded-lg shadow-lg p-8 border border-blue-100">
      <h2 className="text-xl font-bold mb-4 text-blue-900">Raise a New Ticket</h2>
      <form onSubmit={handleSubmit} className="space-y-4 mb-8">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Title</label>
          <input type="text" className="w-full border border-gray-300 rounded px-3 py-2" maxLength={200} value={title} onChange={e => setTitle(e.target.value)} required />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
          <textarea className="w-full border border-gray-300 rounded px-3 py-2" maxLength={10000} value={description} onChange={e => setDescription(e.target.value)} required />
        </div>
        <button type="submit" disabled={submitting} className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700">
          {submitting ? 'Submitting...' : 'Submit Ticket'}
        </button>
        {feedback && <div role="status" className="text-slate-800 mt-2">{feedback}</div>}
      </form>
      <h3 className="text-lg font-semibold mb-4 text-blue-900">Your Tickets</h3>
      {readError ? <p role="alert">Unable to load tickets. Check your access and reconnect.</p> : ticketsLoading ? <p>Loading tickets…</p> : tickets.length === 0 ? (
        <div className="text-center text-gray-500">No tickets found.</div>
      ) : (
        <div className="space-y-4">
          {tickets.map(ticket => (
            <div key={ticket.id} className="bg-slate-50/80 rounded-lg p-4 border border-gray-200">
              {editingId === ticket.id ? (
                <form onSubmit={handleEditSubmit} className="space-y-2">
                  <input type="text" className="w-full border rounded px-2 py-1" maxLength={200} value={editTitle} onChange={e => setEditTitle(e.target.value)} required />
                  <textarea className="w-full border rounded px-2 py-1" maxLength={10000} value={editDescription} onChange={e => setEditDescription(e.target.value)} required />
                  <div className="flex gap-2">
                    <button type="submit" disabled={editSubmitting} className="px-3 py-1 bg-green-600 text-white rounded">
                      {editSubmitting ? 'Saving...' : 'Save'}
                    </button>
                    <button type="button" className="px-3 py-1 bg-gray-200 text-gray-700 rounded" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="flex justify-between items-center">
                    <div>
                      <div className="font-medium text-slate-800">{ticket.title}</div>
                      <div className="text-sm text-slate-600 mt-1">{ticket.description}</div>
                    </div>
                    <button className="text-blue-600 hover:underline" onClick={() => startEdit(ticket)}>
                      Edit
                    </button>
                  </div>
                  <div className="text-xs text-slate-700 mt-2">Status: <span className="font-semibold">{ticket.status}</span></div>
                  <div className="text-xs text-slate-500">Last updated: {ticket.updatedAt ? new Date(ticket.updatedAt).toLocaleString() : '—'}</div>
                  {/* IT Helpdesk comment history */}
                  {replies(ticket).length > 0 && (
                    <div className="mt-3 bg-slate-100 rounded p-2 border border-slate-200">
                      <div className="font-semibold text-xs text-slate-700 mb-1">IT Helpdesk Replies:</div>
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
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default TicketPage; 