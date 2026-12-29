// Called inside the serializable bill transaction, after operation replay checks.
export function checkCustomerOrderThrottle(tickets, now = new Date()) {
  const timestamps = tickets
    .map((ticket) => new Date(ticket.createdAt).getTime())
    .sort((a, b) => b - a);
  let wait = timestamps.length ? Math.max(0, timestamps[0] + 5000 - now.getTime()) : 0;
  if (timestamps.length >= 12) wait = Math.max(wait, timestamps[11] + 60000 - now.getTime());
  if (wait > 0)
    throw Object.assign(new Error('โต๊ะนี้เพิ่งส่งรายการ กรุณารอสักครู่แล้วลองใหม่'), {
      status: 429,
      retryAfter: Math.ceil(wait / 1000),
    });
}
