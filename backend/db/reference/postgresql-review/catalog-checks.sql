SET search_path=portal_review,lab,pg_catalog;
-- Exercise each nullable column on its real table, in an admissible row state.
DO $$
DECLARE r record; pre text; ordering text; filter text;
BEGIN
 FOR r IN SELECT table_name t,column_name c FROM information_schema.columns
          WHERE table_schema='portal_review' AND is_nullable='YES' ORDER BY table_name,ordinal_position LOOP
  pre:=''; filter:='true';
  IF r.t='document_submission' AND r.c='storage_key' THEN pre:='UPDATE document_submission SET storage_key=NULL,purged_at=now(); '; END IF;
  IF r.t='fee_change' AND r.c LIKE 'new_%' THEN pre:='INSERT INTO fee_change VALUES(id(31),2,''entered_in_error'',150000,50000,NULL,NULL,id(1),now(),''Correction''); '; END IF;
  IF r.t='case_fee' THEN pre:='UPDATE case_fee SET agreed_amount=NULL,total_received=NULL; '; END IF;
  IF r.t='email_delivery_attempt' AND r.c='finished_at' THEN pre:='INSERT INTO email_delivery_attempt VALUES(id(91),3,now(),NULL,''pending'',NULL,NULL); '; END IF;
  PERFORM probe('X03 optional NULL '||r.t||'.'||r.c,'ACCEPT',pre||format(
   'UPDATE %I SET %I=NULL WHERE ctid=(SELECT ctid FROM %I ORDER BY (%I IS NULL) DESC LIMIT 1)',r.t,r.c,r.t,r.c));
 END LOOP;
END $$;
-- Isolate each FK from other references to the same parent. Reconstruct its exact
-- types and FK definition from the catalog on TEMP copies; key-only parents;
-- actual-table orphan checks and shared-parent deletes are in checks.sql.
DO $$
DECLARE f record; child_cols text; parent_cols text; names_c text; names_p text; vals text; update_key text; new_val text;
BEGIN
 FOR f IN SELECT * FROM pg_constraint WHERE connamespace='portal_review'::regnamespace AND contype='f' ORDER BY conname LOOP
 SELECT string_agg(format('%I %s',c.attname,format_type(c.atttypid,c.atttypmod)),', ' ORDER BY o.i),
        string_agg(format('%I %s',p.attname,format_type(p.atttypid,p.atttypmod)),', ' ORDER BY o.i),
        string_agg(quote_ident(c.attname),', ' ORDER BY o.i),string_agg(quote_ident(p.attname),', ' ORDER BY o.i),
        string_agg(CASE WHEN p.atttypid='uuid'::regtype THEN 'id(1)' ELSE '1' END,', ' ORDER BY o.i),
        (array_agg(p.attname ORDER BY o.i))[1],(array_agg(CASE WHEN p.atttypid='uuid'::regtype THEN 'id(2)' ELSE '2' END ORDER BY o.i))[1]
 INTO child_cols,parent_cols,names_c,names_p,vals,update_key,new_val
 FROM unnest(f.conkey,f.confkey) WITH ORDINALITY o(cn,pn,i)
 JOIN pg_attribute c ON c.attrelid=f.conrelid AND c.attnum=o.cn JOIN pg_attribute p ON p.attrelid=f.confrelid AND p.attnum=o.pn;
 EXECUTE format('CREATE TEMP TABLE fk_parent(%s, PRIMARY KEY(%s))',parent_cols,names_p);
 EXECUTE format('CREATE TEMP TABLE fk_child(%s, %s)',child_cols,
 replace(pg_get_constraintdef(f.oid),'REFERENCES '||f.confrelid::regclass||'(', 'REFERENCES fk_parent('));
 EXECUTE format('INSERT INTO fk_parent VALUES (%s)',vals);
 EXECUTE format('INSERT INTO fk_child VALUES (%s)',vals);
 PERFORM probe('X04 isolated parent delete '||f.conname,'23503','DELETE FROM pg_temp.fk_parent');
 PERFORM probe('X04 isolated parent key edit '||f.conname,'23503',format('UPDATE pg_temp.fk_parent SET %I=%s',update_key,new_val));
 DROP TABLE pg_temp.fk_child,pg_temp.fk_parent;
 END LOOP;
END $$;
-- Child minimum cardinality counterexamples.
SELECT probe('GAP C01 case created without applicant or opening history','REJECT',$$
INSERT INTO consultancy_case SELECT id(34),NULL,main_client_id,country_id,visa_type_id,current_stage_id,created_by_account_id,opened_at,'CASE-EMPTY' FROM consultancy_case WHERE case_id=id(31)
$$);
SELECT probe('GAP P02 publication without first revision','REJECT',$$
INSERT INTO published_progress_update VALUES(id(64),id(31),2)
$$);
SELECT probe('GAP W03 appointment without first change','REJECT',$$
INSERT INTO appointment VALUES(id(74),id(31),NULL)
$$);
SELECT probe('GAP F02 fee without first history entry','REJECT',$$
INSERT INTO case_fee VALUES(id(32),100,0)
$$);
SELECT probe('GAP N03 two in-flight attempts for one alert','REJECT',$$
INSERT INTO email_delivery_attempt VALUES(id(91),3,now(),NULL,'pending',NULL,NULL),(id(91),4,now(),NULL,'pending',NULL,NULL)
$$);
SELECT probe('GAP C02 retired country still selectable for new work','REJECT',$$
UPDATE destination_country SET retired_at=now();
INSERT INTO consultancy_case SELECT id(34),NULL,main_client_id,country_id,visa_type_id,current_stage_id,created_by_account_id,now(),'CASE-RETIRED' FROM consultancy_case WHERE case_id=id(31)
$$);
