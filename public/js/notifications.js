import { api } from './api.js';
import { toast } from './ui.js';

/**
 * Exam alerts for students. Polls the server for one-time notifications:
 *   - exam_started      when an exam window opens
 *   - exam_ending_soon  30 minutes before the exam window closes
 * Each alert is shown as an in-app toast, and also as a native browser
 * notification when the student has allowed notifications for this site.
 */
const POLL_MS = 15000;
let timer = 0;
let generation = 0;

export function stopExamAlerts() {
  generation += 1;
  if (timer) {
    clearTimeout(timer);
    timer = 0;
  }
}

function showNative(n) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    // eslint-disable-next-line no-new
    new Notification(n.type === 'exam_ending_soon' ? 'Exam ending soon — ExamX' : 'Exam starting — ExamX', {
      body: n.message,
      icon: '/favicon.svg',
      tag: `examx-${n.exam_id}-${n.type}`,
    });
  } catch {
    /* Browser notifications are optional; the in-app toast already showed the alert. */
  }
}

export function startExamAlerts() {
  stopExamAlerts();
  const gen = generation;

  const poll = async () => {
    if (gen !== generation) return;
    try {
      const data = await api('GET', '/api/student/notifications', undefined, { allow401: true });
      if (gen !== generation) return;
      for (const n of data.notifications || []) {
        toast(n.message, n.type === 'exam_ending_soon' ? 'warning' : 'info', {
          duration: n.type === 'exam_ending_soon' ? 9000 : 6500,
        });
        showNative(n);
      }
    } catch {
      /* Alerts must never interrupt the page or an exam — the next poll simply retries. */
    }
    if (gen === generation) timer = setTimeout(poll, POLL_MS);
  };

  poll();
}
