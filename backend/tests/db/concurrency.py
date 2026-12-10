"""Run after SQL checks on a fresh disposable database. Each race commits synthetic data."""
import argparse
import csv
import re
import select
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

args = argparse.ArgumentParser()
args.add_argument("--container", required=True, help="full disposable container ID from db:verify")
opt = args.parse_args()
if not re.fullmatch(r"[0-9a-f]{64}", opt.container):
    args.error("expected the full disposable container ID from db:verify")
client = ["docker", "exec", "-i", opt.container,
    "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose",
    "-h", "/var/run/postgresql", "-U", "postgres", "-d", "portal_test"]
setup = "SET search_path=portal,lab,pg_catalog; SET TIME ZONE 'UTC'; SET statement_timeout='15s';\n"


def execute(statement):
    return subprocess.run(client, input=setup + statement + "\n", capture_output=True,
                          text=True, timeout=25)


def query(statement):
    result = execute(statement)
    if result.returncode:
        raise RuntimeError(result.stderr)
    return result.stdout.strip()


identity = query("SELECT current_database(), current_setting('portal.verifier_container', true)")
if identity != "portal_test|" + opt.container:
    sys.exit("Expected the portal_test database marked by this disposable verifier container")

output = csv.writer(sys.stdout, delimiter="\t", lineterminator="\n")
output.writerow(["test", "expected_wait", "observed_wait", "expected_B", "actual_B",
                 "expected_state", "actual_state", "status"])
failures = []


def race(name, first, second, expected_b, postcondition):
    """Hold transaction A open, observe B actually blocked by A, then commit A."""
    with subprocess.Popen(client, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True, bufsize=1) as a:
        try:
            a.stdin.write(setup + "\\o /dev/null\nSET application_name='portal_A'; BEGIN;\n"
                          + first + "\n\\echo LOCK_HELD\n")
            a.stdin.flush()
            if not select.select([a.stdout], [], [], 12)[0] or a.stdout.readline().strip() != "LOCK_HELD":
                raise RuntimeError("holder did not reach marker for " + name)
            with ThreadPoolExecutor(max_workers=1) as pool:
                future = pool.submit(execute, "SET application_name='portal_B'; BEGIN;\n"
                                     + second + "\nCOMMIT;")
                observed = False
                deadline = time.monotonic() + 8
                while time.monotonic() < deadline and not future.done():
                    blocked = query("""SELECT EXISTS(SELECT FROM pg_stat_activity b
                        JOIN pg_stat_activity a ON a.pid=ANY(pg_blocking_pids(b.pid))
                        WHERE b.application_name='portal_B' AND a.application_name='portal_A')""")
                    if blocked == "t":
                        observed = True
                        break
                    time.sleep(0.04)
                a.stdin.write("COMMIT;\n\\q\n")
                a.stdin.flush()
                a.wait(timeout=10)
                if a.returncode:
                    raise RuntimeError(a.stderr.read())
                b = future.result(timeout=18)
            if b.returncode:
                match = re.search(r"ERROR:\s+([A-Z0-9]{5}):", b.stderr)
                outcome = match.group(1) if match else b.stderr.strip()
            else:
                outcome = "COMMIT"
            state = query("SELECT " + postcondition)
            passed = observed and outcome == expected_b and state == "t"
            output.writerow([name, "yes", "yes" if observed else "no", expected_b, outcome,
                             "true", {"t":"true","f":"false"}.get(state,state), "PASS" if passed else "FAIL"])
            sys.stdout.flush()
            if not passed:
                failures.append(name)
        finally:
            if a.poll() is None:
                a.kill()


def allocate(parent, where, insert):
    # Distinct commands give READ COMMITTED a fresh snapshot after the lock wait.
    return f"SELECT 1 FROM {parent} WHERE {where} FOR UPDATE;\n{insert};"


assignment = allocate("consultancy_case","case_id=id(31)","""INSERT INTO assignment_change
 SELECT id(31),max(change_no)+1,id(1),id(1),now() FROM assignment_change WHERE case_id=id(31)""")
race("C04 locked assignment numbering", assignment, assignment, "COMMIT",
     "(SELECT array_agg(change_no ORDER BY change_no)=ARRAY[1,2,3] FROM assignment_change WHERE case_id=id(31))")
race("C04 duplicate explicit history number",
     "INSERT INTO assignment_change VALUES(id(32),2,NULL,id(1),now());",
     "INSERT INTO assignment_change VALUES(id(32),2,id(1),id(1),now());", "23505",
     "(SELECT count(*)=1 AND count(assignee_account_id)=0 FROM assignment_change WHERE case_id=id(32) AND change_no=2)")
review = allocate("evidence_requirement","requirement_id=id(52)","""INSERT INTO submission_review
 SELECT id(56),max(review_no)+1,id(1),now(),'accepted',NULL FROM submission_review WHERE submission_id=id(56)""")
race("D02 simultaneous reviews",review,review,"COMMIT","(SELECT max(review_no)=3 AND count(*)=3 FROM submission_review WHERE submission_id=id(56))")
def receipt(key):
    return allocate("evidence_requirement","requirement_id=id(52)",f"""INSERT INTO document_submission
 (requirement_id,version_no,uploaded_by_account_id,received_at,original_filename,storage_key,size_bytes,content_type)
 SELECT id(52),max(version_no)+1,id(1),now(),'sample','{key}',20,'application/pdf' FROM document_submission WHERE requirement_id=id(52)""")
race("D02 concurrent confirmed receipt numbering",receipt("race/v3"),receipt("race/v4"),"COMMIT",
     "(SELECT array_agg(version_no ORDER BY version_no)=ARRAY[1,2,3,4] FROM document_submission WHERE requirement_id=id(52))")
revision = allocate("published_progress_update","update_id=id(61)","""INSERT INTO progress_update_revision
 SELECT id(61),max(revision_no)+1,'correct',NULL,'Sample revision',id(1),now() FROM progress_update_revision WHERE update_id=id(61)""")
race("P02 locked progress revision numbering",revision,revision,"COMMIT","(SELECT max(revision_no)=3 AND count(*)=3 FROM progress_update_revision WHERE update_id=id(61))")
change_stage = """SELECT 1 FROM consultancy_case WHERE case_id=id(31) FOR UPDATE;
WITH moved AS (UPDATE consultancy_case SET current_stage_id=id(23) WHERE case_id=id(31) AND current_stage_id=id(22) RETURNING case_id)
INSERT INTO case_stage_change SELECT case_id,2,id(22),id(23),id(1),now() FROM moved;"""
race("P01 stale second transition suppressed",change_stage,change_stage,"COMMIT",
     "(SELECT current_stage_id=id(23) FROM consultancy_case WHERE case_id=id(31)) AND (SELECT count(*)=2 FROM case_stage_change WHERE case_id=id(31))")
def receive(delta):
    return allocate("case_fee","case_id=id(31)",f"""INSERT INTO fee_change
 SELECT f.case_id,(SELECT max(change_no)+1 FROM fee_change h WHERE h.case_id=f.case_id),'receipt',
 f.agreed_amount,f.total_received,f.agreed_amount,f.total_received+{delta},id(1),clock_timestamp(),NULL FROM case_fee f WHERE case_id=id(31);
 UPDATE case_fee SET total_received=total_received+{delta} WHERE case_id=id(31)""")
race("F02 two receipts preserve both increments",receive(1),receive(2),"COMMIT",
     "(SELECT total_received=50003 FROM case_fee WHERE case_id=id(31)) AND (SELECT previous_total_received=50001 AND new_total_received=50003 FROM fee_change WHERE case_id=id(31) AND change_no=3)")
invite = """UPDATE account_invitation SET redeemed_at='2026-01-03' WHERE invitation_id=id(5)
 AND redeemed_at IS NULL AND revoked_at IS NULL AND issued_at <= '2026-01-03' AND expires_at>'2026-01-03' RETURNING invitation_id;"""
# Use different timestamps to prove B did not overwrite the first redemption.
race("I02 guarded redemption consumed once",invite,invite.replace("01-03","01-04"),"COMMIT",
     "(SELECT redeemed_at='2026-01-03' FROM account_invitation WHERE invitation_id=id(5))")
grant = "INSERT INTO applicant_access_authorisation(applicant_id,grantee_client_id,granted_at) VALUES(id(44),id(11),now());"
race("C03 concurrent duplicate live grants",grant,grant,"23505",
     "(SELECT count(*)=1 FROM applicant_access_authorisation WHERE applicant_id=id(44) AND revoked_at IS NULL)")
lockgrant = "SELECT 1 FROM case_applicant WHERE applicant_id=id(44) FOR UPDATE;\n"
race("C03 serial revoke then regrant",lockgrant+"UPDATE applicant_access_authorisation SET revoked_at=now() WHERE applicant_id=id(44) AND revoked_at IS NULL;",lockgrant+grant,"COMMIT",
     "(SELECT count(*)=2 AND count(revoked_at)=1 FROM applicant_access_authorisation WHERE applicant_id=id(44))")
alert = """INSERT INTO portal_notification(recipient_account_id,case_id,appointment_id,change_no,alert_kind,event_key,visible_from)
 VALUES(id(3),id(31),id(72),1,'appointment_reminder','reminder:72:2026-02-01T07:00:00Z',now())
 ON CONFLICT(recipient_account_id,event_key) DO NOTHING;"""
race("N01 identical reminder produces one alert",alert,alert,"COMMIT",
     "(SELECT count(*)=1 FROM portal_notification WHERE event_key='reminder:72:2026-02-01T07:00:00Z')")
# Complete a failed attempt before allocating a retry. Both workers serialize.
attempt = allocate("portal_notification", "notification_id=id(92)", """
 INSERT INTO email_delivery_attempt
 SELECT id(92),coalesce(max(attempt_no),0)+1,now(),now(),'failed','temporary_failure',NULL
 FROM email_delivery_attempt WHERE notification_id=id(92)""")
race("N03 serialized retry numbers", attempt, attempt, "COMMIT",
     "(SELECT array_agg(attempt_no ORDER BY attempt_no)=ARRAY[1,2] FROM email_delivery_attempt WHERE notification_id=id(92))")

# Distinct sequence numbers ensure that only the partial index can reject B.
def claim(number):
    return f"INSERT INTO email_delivery_attempt VALUES(id(93),{number},now(),NULL,'pending',NULL,NULL);"


race("N03 competing pending claims", claim(1), claim(2), "23505",
     "(SELECT count(*)=1 AND min(attempt_no)=1 AND bool_and(outcome='pending') FROM email_delivery_attempt WHERE notification_id=id(93))")

link = "UPDATE client SET account_id=id(4) WHERE client_id=id(12);"
change_role = "UPDATE account SET role='employee',display_name='Worker' WHERE account_id=id(4);"
race("I01 account linked while role changes", link, change_role, "23514",
     "(SELECT role='client' FROM account JOIN client USING(account_id) WHERE account_id=id(4))")

query("""BEGIN;
 INSERT INTO appointment VALUES(id(74),id(31),NULL);
 INSERT INTO appointment_change VALUES(id(74),1,'Synthetic',NULL,now(),'UTC','scheduled',true,id(1),now());
 COMMIT;""")
new_alert = """INSERT INTO portal_notification(recipient_account_id,case_id,appointment_id,
 change_no,alert_kind,event_key,visible_from)
 VALUES(id(3),id(31),id(74),1,'appointment','race:source',now());"""
race("N01 source move during alert creation", new_alert,
     "UPDATE appointment SET case_id=id(32) WHERE appointment_id=id(74);", "23514",
     """(SELECT count(*)=1 AND bool_and(a.case_id=n.case_id)
         FROM appointment a JOIN portal_notification n USING(appointment_id)
         WHERE n.event_key='race:source')""")
if failures:
    sys.exit("Unexpected outcomes: " + ", ".join(failures))
