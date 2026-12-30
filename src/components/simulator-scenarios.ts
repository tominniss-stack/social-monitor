/** Sample events the webhook simulator can send (see /api/webhooks/simulate). */
export const SIMULATOR_SCENARIOS = [
  { id: 'paid_ad_lead', title: 'Sales question on a paid ad', expect: 'Instagram ad comment. Expect P1 · Sales lead with a draft.', customText: true },
  { id: 'product_question', title: 'Product question', expect: 'Facebook post comment. Expect P2 · Question.', customText: true },
  { id: 'support_complaint', title: 'Complaint about an outage', expect: 'Instagram comment. Expect P1 · Complaint.', customText: true },
  { id: 'native_reply_sync', title: 'Reply sent from the Instagram app', expect: 'Expect the thread to move to Answered.', customText: false },
  { id: 'gdpr_deletion', title: 'Comment deleted on Meta', expect: 'Expect the comment to be removed here too.', customText: false },
] as const;

export const isSimulatorFailure = (r: any) => Boolean(r?.error) || r?.success === false;
