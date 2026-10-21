// Test-only helpers: a typedstream-ish attributedBody encoder and a fixture chat.db / AddressBook built with /usr/bin/sqlite3.
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export function typedstream(text: string): Buffer {
  const s = Buffer.from(text, 'utf8')
  const len = s.length < 0x80 ? Buffer.from([s.length]) : s.length < 0x10000 ? Buffer.from([0x81, s.length & 255, s.length >> 8]) : Buffer.from([0x82, s.length & 255, (s.length >> 8) & 255, (s.length >> 16) & 255, 0])
  return Buffer.concat([
    Buffer.from('\x04\x0bstreamtyped\x81\xe8\x03\x84\x01@\x84\x84\x84\x12NSAttributedString\x00\x84\x84\x08NSObject\x00\x85\x92\x84\x84\x84\x08NSString\x01\x94\x84\x01+', 'latin1'),
    len, s, Buffer.from('\x86\x84\x02iI\x01', 'latin1'),
  ])
}

const appleNs = (ms: number) => (BigInt(ms - 978307200000) * 1000000n).toString()
export const T0 = 1_700_000_000_000

const SCHEMA = `
create table handle (ROWID integer primary key, id text);
create table chat (ROWID integer primary key, guid text, display_name text, chat_identifier text, style integer);
create table message (ROWID integer primary key, guid text, text text, attributedBody blob, handle_id integer, date integer, is_from_me integer, is_read integer, cache_has_attachments integer, associated_message_type integer default 0);
create table chat_message_join (chat_id integer, message_id integer);
create table chat_handle_join (chat_id integer, handle_id integer);
create table attachment (ROWID integer primary key, mime_type text);
create table message_attachment_join (message_id integer, attachment_id integer);
insert into handle values (1,'+14155550100'),(2,'+14155550101'),(3,'pat@example.com');
insert into chat values (1,'iMessage;-;+14155550100','','+14155550100',45),(2,'iMessage;-;pat@example.com','','pat@example.com',45),(3,'iMessage;+;chat123','Rowing crew','chat123',43);
insert into chat_handle_join values (1,1),(2,3),(3,1),(3,2),(3,3);
`

export function buildChatDb(path: string): void {
  const m = (id: number, chat: number, text: string | null, body: Buffer | null, handle: number, date: string, me: number, read: number) =>
    `insert into message (ROWID,guid,text,attributedBody,handle_id,date,is_from_me,is_read,cache_has_attachments) values (${id},'g${id}',${text === null ? 'null' : `'${text.replaceAll("'", "''")}'`},${body ? `X'${body.toString('hex')}'` : 'null'},${handle},${date},${me},${read},0);insert into chat_message_join values (${chat},${id});`
  const sql = SCHEMA + [
    m(1, 1, 'Hello there', null, 1, appleNs(T0), 0, 1),
    m(2, 1, 'Running late \u{1F600}', null, 0, appleNs(T0 + 60_000), 1, 1),
    m(3, 1, null, typedstream('Only in the blob'), 1, appleNs(T0 + 120_000), 0, 0),
    m(4, 1, null, null, 1, appleNs(T0 + 180_000), 0, 0),
    m(5, 2, 'Lunch at noon', null, 3, appleNs(T0 + 30_000), 0, 1),
    m(6, 3, 'Row at 6am', null, 2, appleNs(T0 + 90_000), 0, 1),
    m(7, 3, 'See you there', null, 0, appleNs(T0 + 100_000), 1, 1),
    m(8, 2, 'Old seconds row', null, 3, '700000000', 0, 1),
    m(9, 2, 'edge of epoch', null, 3, '0', 0, 1),
    `insert into attachment values (1,'image/jpeg');insert into message_attachment_join values (4,1);update message set cache_has_attachments=1 where ROWID=4;`,
  ].join('\n')
  execFileSync('/usr/bin/sqlite3', [path], { input: sql })
}

export function buildAddressBook(dir: string): void {
  mkdirSync(dir, { recursive: true })
  execFileSync('/usr/bin/sqlite3', [join(dir, 'AddressBook-v22.abcddb')], { input: `
create table ZABCDRECORD (Z_PK integer primary key, ZFIRSTNAME text, ZLASTNAME text, ZNICKNAME text, ZORGANIZATION text);
create table ZABCDPHONENUMBER (ZOWNER integer, ZFULLNUMBER text);
create table ZABCDEMAILADDRESS (ZOWNER integer, ZADDRESS text);
insert into ZABCDRECORD values (1,'Sam','Rivera',null,null),(2,'Pat','Lee',null,null),(3,'Sam','Smith',null,null);
insert into ZABCDPHONENUMBER values (1,'(415) 555-0100'),(3,'+1 (212) 555-0199');
insert into ZABCDEMAILADDRESS values (2,'Pat@Example.com');
` })
}
