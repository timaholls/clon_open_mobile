import { dueLabel, isLate, itemsChanged, parseDue, type ChecklistItem } from '../checklists';

const now = new Date(2026, 11, 25, 12);

test('срок пункта: дата без года — ближайшая, несуществующая — нет', () => {
  expect(parseDue('26.12', now)).toBe('2026-12-26');
  expect(parseDue('25.12', now)).toBe('2026-12-25');
  expect(parseDue('5.1', now)).toBe('2027-01-05');
  expect(parseDue('01.02.2028', now)).toBe('2028-02-01');
  expect(parseDue('31.02', now)).toBeNull();
  expect(parseDue('завтра', now)).toBeNull();
  expect(dueLabel('2027-01-05')).toBe('05.01.2027');
});

test('просрочено — со следующего дня', () => {
  expect(isLate('2026-12-24', now)).toBe(true);
  expect(isLate('2026-12-25', now)).toBe(false);
  expect(isLate(null, now)).toBe(false);
});

test('пункты отправляются, только если менялись: иначе сервер сбросил бы отметки', () => {
  const was = [
    { id: 1, task: 'Счёт ', description: '', due_date: '2026-12-30', is_done: true, assignee_id: null },
    { id: 2, task: 'Акт', description: 'два экземпляра', due_date: null, is_done: false, assignee_id: 7 },
  ] as ChecklistItem[];
  const same = [
    { id: 1, task: 'Счёт', description: '', due_date: '2026-12-30', assignee_id: null },
    { id: 2, task: 'Акт', description: 'два экземпляра', due_date: null, assignee_id: 7 },
  ];
  expect(itemsChanged(was, same)).toBe(false);
  expect(itemsChanged(was, [...same].reverse())).toBe(true);
  expect(itemsChanged(was, same.slice(0, 1))).toBe(true);
  expect(itemsChanged(was, [same[0], { ...same[1], assignee_id: null }])).toBe(true);
  expect(itemsChanged(was, [...same, { task: 'Новый', description: '', due_date: null, assignee_id: null }])).toBe(true);
});
