// Lets simulated people edit one document over a slow, unreliable connection.
import assert from "node:assert/strict";
import { test } from "node:test";
import Delta from "quill-delta";
import { Sync, tidy } from "./sync.js";

const randomizer = (seed) => (n) => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return (seed >> 8) % n;
};

// What document_server.ex does.
class Server {
  constructor() {
    this.document = new Delta().insert("Hello\n");
    this.operations = [];
  }

  apply({ delta, revision, id }) {
    if (this.operations.some((operation) => operation.id === id)) return;
    const newer = this.operations.slice(revision);
    const change = newer.reduce((acc, old) => old.delta.transform(acc, true), new Delta(delta));
    this.document = this.document.compose(change);
    this.operations.push({ delta: change, revision: this.operations.length + 1, id });
  }
}

let typed = 0;
const uniqueCharacter = () => String.fromCodePoint(0x4e00 + (typed++ % 20000));

class Person {
  constructor(server, name) {
    this.server = server;
    this.name = name;
    this.kept = { revision: 0, document: server.document };
    this.open();
  }

  // Continues with what the browser kept, which can be older than what we last had.
  open() {
    const { revision, unsent, document } = this.kept;
    this.document = document;
    this.outbox = [];
    this.online = false;
    this.sync = new Sync({
      revision,
      unsent,
      author: this.name,
      send: (operation) => this.online && this.outbox.push(structuredClone(operation)),
      apply: (delta) => (this.document = this.document.compose(delta)),
      onSaved: () => this.sync.saved || this.keep(),
    });
  }

  keep() {
    const { revision, unsent } = this.sync;
    this.kept = structuredClone({ revision, unsent });
    this.kept.document = this.document;
  }

  disconnect() {
    this.online = false;
    this.outbox = [];
  }

  edit(random) {
    const length = this.document.length();
    const at = random(length);
    const size = random(Math.min(4, length - at));
    const delta = new Delta().retain(at);
    if (size > 0 && random(2)) delta.delete(size);
    else if (size > 0) delta.retain(size, { [["bold", "header", "list", "blockquote"][random(4)]]: random(3) ? true : null });
    else delta.insert(uniqueCharacter() + ["", "bc", "\n", "😀"][random(4)], [undefined, { bold: true }, { list: true }][random(3)]);
    const before = this.document;
    this.document = before.compose(delta);
    const splitsEmoji = this.document.ops.some(({ insert }) => !insert.isWellFormed());
    // Quill finds some edits by comparing, which can seem to replace the last line break.
    const correction = this.sync.edit(splitsEmoji || random(2) ? delta : before.diff(this.document), before);
    this.document = this.document.compose(correction);
  }

  deliver() {
    if (!this.online) return;
    const operation = this.server.operations[this.seen];
    if (operation) this.sync.receive(structuredClone(this.server.operations[this.seen++]));
  }

  upload() {
    const operation = this.outbox.shift();
    if (operation) this.server.apply(operation);
  }

  reconnect() {
    this.disconnect();
    this.online = true;
    this.seen = this.sync.revision;
    this.server.operations.slice(this.seen).forEach(() => this.deliver());
    this.keep();
    this.sync.resend();
  }
}

test("everyone ends up with the server's document", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const random = randomizer(seed);
    const server = new Server();
    const people = ["ann", "bob", "cleo"].map((name) => new Person(server, name));

    for (let step = 0; step < 150; step++) {
      const person = people[random(people.length)];
      const action = random(20);
      if (action === 0) random(2) ? person.disconnect() : person.open();
      else if (action === 1) person.reconnect();
      else if (action === 2) person.keep();
      else if (action < 7) person.edit(random);
      else if (action < 13) person.deliver();
      else person.upload();
    }
    people.forEach((person) => person.reconnect());
    while (people.some((p) => !p.sync.saved || p.seen < server.operations.length)) {
      people.forEach((person) => {
        person.upload();
        person.deliver();
      });
    }

    for (const { document } of people) assert.deepEqual(document.ops, server.document.ops, `seed ${seed}`);
    const text = server.document.ops.map(({ insert }) => insert).join("");
    const characters = text.match(/[\u4e00-\u9fff]/g) ?? [];
    assert.equal(new Set(characters).size, characters.length, `seed ${seed}: an edit was made twice`);
  }
});

test("what's typed offline is sent in one piece", () => {
  const server = new Server();
  const person = new Person(server, "ann");
  for (const [i, letter] of ["a", "b", "c"].entries()) {
    const change = new Delta().retain(i).insert(letter);
    person.sync.edit(change, person.document);
    person.document = person.document.compose(change);
  }
  person.reconnect();
  assert.deepEqual(person.outbox.map(({ delta }) => delta.ops), [[{ insert: "abc" }]]);
});

test("operations that arrive early wait for the ones before them", () => {
  const applied = [];
  const sync = new Sync({ revision: 0, author: "ann", send() {}, apply: (d) => applied.push(d.ops[0].insert) });
  const operation = (revision, insert) => ({ revision, id: `bob-${revision}`, delta: { ops: [{ insert }] } });
  [operation(3, "c"), operation(1, "a"), operation(1, "a"), operation(2, "b")].forEach((o) => sync.receive(o));
  assert.deepEqual(applied, ["a", "b", "c"]);
});

test("positions are moved by edits made since", () => {
  const sync = new Sync({ revision: 5, author: "ann", send() {}, apply() {} });
  sync.receive({ revision: 6, id: "bob-1", delta: { ops: [{ insert: "abc" }] } });
  sync.edit(new Delta().insert("x"), new Delta().insert("abchello\n"));
  assert.deepEqual(sync.locate({ index: 2, length: 1 }, 5), { index: 6, length: 1 });
  assert.deepEqual(sync.locate({ index: 2, length: 1 }, 6), { index: 3, length: 1 });
  assert.equal(sync.locate({ index: 2, length: 1 }, 7), undefined);
  assert.equal(sync.locate({ index: 2, length: 1 }, 3), undefined);
});

test("edits never replace the last line break", () => {
  const before = new Delta().insert("ab").insert("\n", { header: 1 }).insert("cd\n");
  const edits = [
    [new Delta().retain(6).insert("x\n"), new Delta().retain(5).insert("\nx")],
    [
      new Delta().retain(3).delete(3),
      new Delta().retain(2).delete(3).retain(1, { header: 1 }),
    ],
    [new Delta().retain(5).insert("x"), new Delta().retain(5).insert("x")],
  ];
  for (const [change, expected] of edits) {
    const kept = tidy(change, before);
    assert.deepEqual(kept.ops, expected.ops);
    assert.deepEqual(before.compose(kept).ops, before.compose(change).ops);
  }
});

test("edits never split an emoji", () => {
  const before = new Delta().insert("a😀\n");
  const replace = new Delta().retain(2).insert("\ude01").delete(1);
  assert.deepEqual(tidy(replace, before).ops, new Delta().retain(1).insert("😁").delete(2).ops);

  const cut = tidy(new Delta().retain(2).delete(1), before);
  assert.deepEqual(before.compose(cut).ops, new Delta().insert("a\ufffd\n").ops);

  const half = new Delta().retain(2).delete(1);
  const correction = new Sync({ send() {} }).edit(half, before);
  assert.deepEqual(before.compose(half).compose(correction).ops, before.compose(cut).ops);
});
