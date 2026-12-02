// OBS-207: a database script failed because the splitter cut at a ";" inside a SQL comment; the statement splitter ignores comments, strings and dollar-quoted bodies.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitSql } from '../../lib/sql-split.mjs';

test('OBS-207: a semicolon in a comment, a string or a function body does not split a statement', () => {
  const sql = [
    '-- header; with a semicolon',
    'CREATE TABLE a (id int); -- trailing; comment',
    "INSERT INTO a VALUES ('x;y');",
    'CREATE FUNCTION f() RETURNS int AS $$ BEGIN RETURN 1; END; $$ LANGUAGE plpgsql;',
  ].join('\n');
  const statements = splitSql(sql);
  assert.equal(statements.length, 3);
  assert.ok(statements.some((s) => /'x;y'/.test(s)), 'the string stays whole');
  assert.ok(statements.some((s) => /RETURN 1; END;/.test(s)), 'the body stays whole');
});
