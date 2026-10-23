import { parseInternalLink } from '../links';

describe('parseInternalLink', () => {
  it('приглашения и чаты сайта, схема приложения; чужое — null', () => {
    expect(parseInternalLink('https://bytegate.ru/messenger/join-group/?t=abc%3Adef')).toEqual({ kind: 'join', token: 'abc:def' });
    expect(parseInternalLink('https://reserve.bytegate.ru/messenger/?chat_id=42')).toEqual({ kind: 'chat', chatId: 42 });
    expect(parseInternalLink('chatcom://join?t=xyz')).toEqual({ kind: 'join', token: 'xyz' });
    expect(parseInternalLink('chatcom://chat/7')).toEqual({ kind: 'chat', chatId: 7 });
    const id = '3f2b8c1e-9d4a-4c6b-8e7f-0a1b2c3d4e5f';
    expect(parseInternalLink(`https://bytegate.ru/messenger/calls/${id}/`)).toEqual({ kind: 'call', callId: id });
    expect(parseInternalLink(`chatcom://call/${id.toUpperCase()}`)).toEqual({ kind: 'call', callId: id });
    expect(parseInternalLink('https://bytegate.ru/messenger/calls/')).toBeNull();
    expect(parseInternalLink('chatcom://call/42')).toBeNull();
    expect(parseInternalLink('https://example.com/messenger/?chat_id=42')).toBeNull();
    expect(parseInternalLink('https://bytegate.ru/messenger/join-group/')).toBeNull();
  });
});
