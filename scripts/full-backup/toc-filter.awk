# Filters the table of contents of a full backup (pg_restore --list) for a
# restore into a NEW Supabase project. Used by restore.sh; an entry that is
# not restored is commented out with ";".
#
# Variables: schemas   file, schemas the target already has (other than public)
#            objects   file, "schema table name" of its triggers and policies,
#                      "- - name" of its event triggers and publications
#            relations file, "schema name" of its tables and sequences
#            skip      regex of "schema table" whose rows are never restored
#            aclout    file: the app's privilege entries (ACL) go there instead,
#                      restore.sh applies them after the main transaction
#
# A TOC line is "<id>; <oid> <oid> <type> <schema> <tag> <owner>", where the
# type and the tag can both hold spaces. The type is matched against the full
# list pg_dump uses, longest first.
BEGIN {
  while ((getline l < schemas) > 0) managed[l] = 1
  while ((getline l < objects) > 0) have[l] = 1
  while ((getline l < relations) > 0) rel[l] = 1
  n = split("PUBLICATION TABLES IN SCHEMA|MATERIALIZED VIEW DATA|TEXT SEARCH CONFIGURATION|TEXT SEARCH DICTIONARY|" \
            "TEXT SEARCH TEMPLATE|TEXT SEARCH PARSER|FOREIGN DATA WRAPPER|SUBSCRIPTION TABLE|PUBLICATION TABLE|" \
            "DATABASE PROPERTIES|PROCEDURAL LANGUAGE|SEQUENCE OWNED BY|MATERIALIZED VIEW|CHECK CONSTRAINT|" \
            "OPERATOR FAMILY|OPERATOR CLASS|ACCESS METHOD|SECURITY LABEL|FOREIGN SERVER|FK CONSTRAINT|" \
            "EVENT TRIGGER|BLOB METADATA|INDEX ATTACH|SEQUENCE SET|ROW SECURITY|FOREIGN TABLE|LARGE OBJECT|" \
            "TABLE ATTACH|USER MAPPING|SUBSCRIPTION|PUBLICATION|DEFAULT ACL|SHELL TYPE|TABLE DATA|CONSTRAINT|" \
            "CONVERSION|STDSTRINGS|SEARCHPATH|STATISTICS|COLLATION|AGGREGATE|EXTENSION|PROCEDURE|TRANSFORM|" \
            "OPERATOR|SEQUENCE|DATABASE|ENCODING|FUNCTION|TRIGGER|COMMENT|DEFAULT|DOMAIN|SCHEMA|POLICY|" \
            "SERVER|INDEX|TABLE|BLOBS|BLOB|TYPE|VIEW|RULE|CAST|ACL", types, "|")
}
/^;/ || NF == 0 { print; next }
{
  line = $0
  rest = line
  sub(/^[0-9]+; [0-9]+ [0-9]+ /, "", rest)
  type = ""
  for (k = 1; k <= n; k++) {
    if (index(rest, types[k] " ") == 1) { type = types[k]; break }
  }
  if (type == "") { print; next }   # unknown: keep, the restore will say if it fails
  rest = substr(rest, length(type) + 2)
  schema = rest; sub(/ .*/, "", schema)
  tag = substr(rest, length(schema) + 2)
  sub(/ [^ ]+$/, "", tag)           # drop the owner
  first = tag; sub(/ .*/, "", first)
  name = substr(tag, length(first) + 2)

  if (type == "EVENT TRIGGER" || type == "PUBLICATION") {
    if (("- - " tag) in have) print ";" line; else print line
    next
  }
  if (type == "DEFAULT ACL") { print ";" line; next }           # the project has its own
  if (schema == "-" && type == "COMMENT" && first == "EXTENSION") { print ";" line; next }  # owner only
  if (schema == "-" && type == "SCHEMA" && (tag in managed)) { print ";" line; next }
  if (schema == "-" && (type == "ACL" || type == "COMMENT") && first == "SCHEMA" && (name in managed)) { print ";" line; next }

  if (schema in managed) {
    if (type == "TABLE DATA" || type == "SEQUENCE SET") {
      key = schema " " tag
      if (key ~ skip || !(key in rel)) print ";" line; else print line
      next
    }
    if (type == "TRIGGER" || type == "POLICY") {
      if ((schema " " first " " name) in have) print ";" line; else print line
      next
    }
    print ";" line
    next
  }
  if (type == "ACL") { print line > aclout; print ";" line; next }
  print line
}
