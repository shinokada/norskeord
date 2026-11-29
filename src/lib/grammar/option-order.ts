/**
 * A random display order for a question's options, shared by the question screen
 * and the reveal screen so the A/B/C labels match on both.
 *
 * The data lists the correct option first in most questions, so showing the options
 * in data order lets "always pick the first one" win. The order is chosen once per
 * question per page load and remembered, so the reveal screen lists the options the
 * way the learner saw them.
 *
 * Returns `order` where `order[position]` is the index of the option (in the data)
 * shown at that position. On the server it returns the data order and does not
 * remember it, so SSR output stays deterministic and the browser still gets a
 * random order.
 */
const orders = new Map<string, number[]>();

export function optionOrder(questionId: string, count: number): number[] {
  const identity = Array.from({ length: count }, (_, i) => i);
  if (typeof window === 'undefined' || count < 2) return identity;

  const cached = orders.get(questionId);
  if (cached && cached.length === count) return cached;

  const order = [...identity];
  for (let k = order.length - 1; k > 0; k--) {
    const j = Math.floor(Math.random() * (k + 1));
    [order[k], order[j]] = [order[j], order[k]];
  }
  orders.set(questionId, order);
  return order;
}
