-- Row count of every table outside the system schemas, one "schema.table|count" line each.
-- upgrade.sh runs it on the old and the new cluster and stops if the two lists differ.
SELECT format('%I.%I', table_schema, table_name) || '|' ||
       (xpath('/row/n/text()',
              query_to_xml(format('SELECT count(*) AS n FROM %I.%I', table_schema, table_name),
                           false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_type = 'BASE TABLE'
  AND table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY 1;
