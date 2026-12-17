"""Prepares one migration file to run inside the staging refresh transaction.

    python3 -I scripts/refresh-staging-migration.py <file.sql>  > cleaned.sql

The refresh (scripts/refresh-staging.sh) runs everything in ONE transaction,
so that a failure leaves staging as it was. A migration's own transaction
control would break that: its COMMIT (or END, the same thing at top level)
would make everything before it permanent half way through.

This reads the file statement by statement, honouring comments, quoted
strings, quoted names and $tag$ bodies (so BEGIN/END inside a function body
are left alone), and:
  - drops top-level BEGIN / START TRANSACTION / COMMIT / END statements;
  - refuses (exit 1, reason on stderr) ROLLBACK, ABORT, SAVEPOINT, RELEASE,
    PREPARE TRANSACTION, COMMIT/ROLLBACK PREPARED, VACUUM, CREATE INDEX
    CONCURRENTLY and psql backslash commands, which cannot run inside it.
"""
import re
import sys

DROP = re.compile(r'(BEGIN|START\s+TRANSACTION|COMMIT|END)\b(\s+(WORK|TRANSACTION))?\s*$', re.I)
REFUSE = re.compile(
    r'(ROLLBACK|ABORT|SAVEPOINT|RELEASE|PREPARE\s+TRANSACTION|VACUUM|'
    r'COMMIT\s+PREPARED|CREATE\s+(UNIQUE\s+)?INDEX\s+CONCURRENTLY|'
    r'DROP\s+INDEX\s+CONCURRENTLY|REINDEX\s+.*CONCURRENTLY)\b', re.I | re.S)


def statements(sql):
    """Yields (text, code) per top-level statement, text with its ';'.
    code is the statement with comments removed, for matching."""
    i, n = 0, len(sql)
    start = 0
    code = []
    while i < n:
        c = sql[i]
        if c == '-' and sql.startswith('--', i):
            j = sql.find('\n', i)
            i = n if j < 0 else j
            continue
        if c == '/' and sql.startswith('/*', i):
            depth, i = 1, i + 2
            while i < n and depth:
                if sql.startswith('/*', i):
                    depth, i = depth + 1, i + 2
                elif sql.startswith('*/', i):
                    depth, i = depth - 1, i + 2
                else:
                    i += 1
            code.append(' ')
            continue
        if c == "'":
            escape = i > 0 and sql[i - 1] in 'eE' and (i < 2 or not (sql[i - 2].isalnum() or sql[i - 2] == '_'))
            j = i + 1
            while j < n:
                if escape and sql[j] == '\\':
                    j += 2
                    continue
                if sql[j] == "'":
                    if j + 1 < n and sql[j + 1] == "'":
                        j += 2
                        continue
                    break
                j += 1
            code.append(sql[i:j + 1])
            i = j + 1
            continue
        if c == '"':
            j = sql.find('"', i + 1)
            while j >= 0 and j + 1 < n and sql[j + 1] == '"':
                j = sql.find('"', j + 2)
            j = n - 1 if j < 0 else j
            code.append(sql[i:j + 1])
            i = j + 1
            continue
        if c == '$':
            m = re.match(r'\$([A-Za-z_][A-Za-z0-9_]*)?\$', sql[i:])
            prev = sql[i - 1] if i else ' '
            if m and not (prev.isalnum() or prev == '_'):
                tag = m.group(0)
                j = sql.find(tag, i + len(tag))
                j = n if j < 0 else j + len(tag)
                code.append(' $body$ ')
                i = j
                continue
        if c == ';':
            yield sql[start:i + 1], ''.join(code).strip()
            start, code = i + 1, []
            i += 1
            continue
        code.append(c)
        i += 1
    rest = sql[start:]
    if ''.join(code).strip():
        yield rest, ''.join(code).strip()
    elif rest:
        yield rest, ''


def main(path):
    sql = open(path, encoding='utf-8').read()
    out = []
    for text, code in statements(sql):
        if not code:
            out.append(text)
            continue
        for line in code.splitlines():
            if line.lstrip().startswith('\\'):
                print(f'psql command in a statement: {line.strip()[:60]}', file=sys.stderr)
                return 1
        head = code.rstrip(';').strip()
        if DROP.match(head):
            out.append('\n-- (removed: ' + head.split()[0].upper() + ')\n')
            continue
        if REFUSE.match(head):
            print(f'cannot run inside the refresh transaction: {head[:60]}', file=sys.stderr)
            return 1
        out.append(text)
    sys.stdout.write(''.join(out))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
