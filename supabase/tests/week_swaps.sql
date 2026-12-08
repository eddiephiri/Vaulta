-- DESTRUCTIVE FIXTURE SETUP: run ONLY in a fresh disposable test database.
-- psql -v ON_ERROR_STOP=1 -f supabase/tests/week_swaps.sql
--
-- Covers 20261208_week_swap_safeguards.sql: every swap rule, driver requests,
-- admin swaps on the driver's behalf, cancelling, protection against schedule
-- rebuilds, handover settlement and access control.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_user_meta_data jsonb);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT CASE WHEN auth.uid() IS NULL THEN 'anon' ELSE 'authenticated' END $$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;

CREATE TABLE public.workspaces(id uuid PRIMARY KEY,name text);
CREATE TABLE public.workspace_users(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,workspace_id uuid,user_id uuid,role text,
    expires_at timestamptz,authorized_apps text[],editable_apps text[],last_active_workspace boolean);
CREATE TABLE public.vehicles(id uuid PRIMARY KEY,workspace_id uuid,plate text,make text,model text,year int,odometer_km int,
    status text CHECK(status IN ('active','inactive')));
CREATE TABLE public.drivers(id uuid PRIMARY KEY,workspace_id uuid,user_id uuid,name text,vehicle_id uuid REFERENCES public.vehicles(id),
    salary_zmw numeric,hire_date date,active boolean,phone text);
CREATE TABLE public.cashing_schedules(id uuid PRIMARY KEY,workspace_id uuid,vehicle_id uuid REFERENCES public.vehicles(id),
    income_source text,cashing_day_of_week int,cycle_weeks int,salary_week int,anchor_date date,target_amount_zmw numeric,
    active boolean,created_at timestamptz DEFAULT now());
CREATE TABLE public.expected_cashings(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,workspace_id uuid,
    vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE CASCADE,schedule_id uuid REFERENCES public.cashing_schedules(id),
    expected_date date,is_salary_week boolean NOT NULL DEFAULT false,week_number int,status text NOT NULL DEFAULT 'pending',
    transaction_id uuid,income_record_id uuid,target_amount_zmw numeric,shortfall_zmw numeric DEFAULT 0,created_at timestamptz DEFAULT now());

-- Same rules as guest_granular_permissions.sql.
CREATE FUNCTION public.has_app_access(_workspace_id uuid,_app_id text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE r text; apps text[]; BEGIN
  SELECT role,authorized_apps INTO r,apps FROM public.workspace_users WHERE workspace_id=_workspace_id AND user_id=auth.uid() AND (expires_at IS NULL OR expires_at>now());
  IF r IN ('owner','admin','member') THEN RETURN true; ELSIF r='guest' THEN RETURN _app_id=ANY(apps); END IF; RETURN false; END $$;
CREATE FUNCTION public.has_app_write_access(_workspace_id uuid,_app_id text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE r text; apps text[]; BEGIN
  SELECT role,editable_apps INTO r,apps FROM public.workspace_users WHERE workspace_id=_workspace_id AND user_id=auth.uid() AND (expires_at IS NULL OR expires_at>now());
  IF r IN ('owner','admin','member') THEN RETURN true; ELSIF r='guest' THEN RETURN _app_id=ANY(apps); END IF; RETURN false; END $$;

\ir ../loans_and_swaps.sql
\ir ../swap_requests.sql
\ir ../migrations/20260809120000_vehicle_inactive_cascade_cashings.sql
\ir ../migrations/20261025_activity_log.sql
\ir ../migrations/20261208_week_swap_safeguards.sql
-- Re-running must be safe.
\ir ../migrations/20261208_week_swap_safeguards.sql

GRANT USAGE ON SCHEMA public TO authenticated, anon;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO authenticated;

-- ─── Fixtures ────────────────────────────────────────────────────────────────
-- Workspace A: owner, guest with read-only transport. Workspace B: outsider.
-- V1 (driver D1), V3 (driver D3), V2 (driver D2). 4-week cycles, salary week 4,
-- target 500. Cycle C1 on V1: week 1 is tomorrow.
INSERT INTO auth.users VALUES
 ('11111111-1111-1111-1111-111111111111','owner@example.test','{}'),
 ('22222222-2222-2222-2222-222222222222','guest@example.test','{}'),
 ('33333333-3333-3333-3333-333333333333','outsider@example.test','{}'),
 ('d1d1d1d1-0000-0000-0000-000000000001','d1@drivers.example.test','{}'),
 ('d2d2d2d2-0000-0000-0000-000000000002','d2@drivers.example.test','{}'),
 ('d3d3d3d3-0000-0000-0000-000000000003','d3@drivers.example.test','{}');
INSERT INTO public.workspaces VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','A'),('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','B');
INSERT INTO public.workspace_users(workspace_id,user_id,role,authorized_apps,editable_apps) VALUES
 ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','11111111-1111-1111-1111-111111111111','owner',NULL,NULL),
 ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','22222222-2222-2222-2222-222222222222','guest','{transport}','{}'),
 ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','33333333-3333-3333-3333-333333333333','owner',NULL,NULL);
INSERT INTO public.vehicles(id,workspace_id,plate,make,model,status) VALUES
 ('0000000a-0000-0000-0000-000000000001','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','V1','Toyota','Vitz','active'),
 ('0000000a-0000-0000-0000-000000000002','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','V2','Toyota','Vitz','active'),
 ('0000000a-0000-0000-0000-000000000003','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','V3','Toyota','Vitz','active');
INSERT INTO public.drivers(id,workspace_id,user_id,name,vehicle_id,hire_date,active) VALUES
 ('0000000d-0000-0000-0000-000000000001','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','d1d1d1d1-0000-0000-0000-000000000001','D1','0000000a-0000-0000-0000-000000000001',CURRENT_DATE-90,true),
 ('0000000d-0000-0000-0000-000000000002','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','d2d2d2d2-0000-0000-0000-000000000002','D2','0000000a-0000-0000-0000-000000000002',CURRENT_DATE-90,true),
 ('0000000d-0000-0000-0000-000000000003','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','d3d3d3d3-0000-0000-0000-000000000003','D3','0000000a-0000-0000-0000-000000000003',CURRENT_DATE-90,true);
INSERT INTO public.cashing_schedules(id,workspace_id,vehicle_id,cycle_weeks,salary_week,target_amount_zmw,active) VALUES
 ('0000000c-0000-0000-0000-000000000001','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','0000000a-0000-0000-0000-000000000001',4,4,500,true),
 ('0000000c-0000-0000-0000-000000000002','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','0000000a-0000-0000-0000-000000000002',4,4,500,true),
 ('0000000c-0000-0000-0000-000000000003','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','0000000a-0000-0000-0000-000000000003',4,4,500,true);

-- V1: previous cycle C0 (salary 6 days ago), C1 starting tomorrow, C2.
-- V2: C1 like V1. V3: cycle whose week 1 was 5 days ago (still pending).
CREATE FUNCTION public.t_week(p_vehicle int, p_offset int, p_wk int) RETURNS void LANGUAGE sql AS $$
    INSERT INTO public.expected_cashings(workspace_id,vehicle_id,schedule_id,expected_date,is_salary_week,week_number,target_amount_zmw)
    VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',('0000000a-0000-0000-0000-00000000000'||p_vehicle)::uuid,
            ('0000000c-0000-0000-0000-00000000000'||p_vehicle)::uuid,CURRENT_DATE+p_offset,p_wk=4,p_wk,CASE WHEN p_wk=4 THEN 0 ELSE 500 END)
$$;
SELECT public.t_week(1,o,w) FROM (VALUES (-27,1),(-20,2),(-13,3),(-6,4),(1,1),(8,2),(15,3),(22,4),(29,1),(36,2),(43,3),(50,4)) v(o,w);
SELECT public.t_week(2,o,w) FROM (VALUES (1,1),(8,2),(15,3),(22,4)) v(o,w);
SELECT public.t_week(3,o,w) FROM (VALUES (-5,1),(2,2),(9,3),(16,4),(23,1),(30,2),(37,3),(44,4)) v(o,w);

-- Look up a week by vehicle and day offset from today.
CREATE FUNCTION public.wk(p_vehicle int, p_offset int) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$
    SELECT id FROM public.expected_cashings
    WHERE vehicle_id = ('0000000a-0000-0000-0000-00000000000'||p_vehicle)::uuid AND expected_date = CURRENT_DATE + p_offset
$$;
CREATE FUNCTION public.test_assert(condition boolean,message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF condition IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',message; END IF; END $$;
-- Runs p_sql and requires it to fail with an error containing p_fragment.
CREATE FUNCTION public.test_raises(p_sql text,p_fragment text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE ok boolean := false;
BEGIN
    BEGIN EXECUTE p_sql; ok := true;
    EXCEPTION WHEN others THEN
        IF position(p_fragment IN SQLERRM) = 0 THEN RAISE EXCEPTION 'FAIL: % → wrong error: %',p_sql,SQLERRM; END IF;
    END;
    IF ok THEN RAISE EXCEPTION 'FAIL: % should have failed with "%"',p_sql,p_fragment; END IF;
END $$;
CREATE FUNCTION public.as_user(p uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims',json_build_object('sub',p,'session_id','s')::text,false)
$$;
CREATE FUNCTION public.flags(p_vehicle int, p_offset int) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$
    SELECT is_salary_week::text||'/'||target_amount_zmw::int::text FROM public.expected_cashings
    WHERE id = public.wk(p_vehicle,p_offset)
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;
-- Re-apply the migration's revokes that the blanket grant above just undid.
REVOKE ALL ON FUNCTION public._check_week_swap(uuid,uuid),public._apply_week_swap(uuid,uuid,text,text,uuid,uuid),
    public._settle_week_swaps(uuid,date,text),public._require_transport_write(uuid) FROM authenticated;

SET ROLE authenticated;

-- ─── Admin swap rules ────────────────────────────────────────────────────────
SELECT public.as_user('11111111-1111-1111-1111-111111111111');
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(1,1),public.wk(1,22),' ')$$,'Enter the reason');
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(1,1),public.wk(1,50),'driver phoned')$$,'same 4-week cycle');
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(1,15),public.wk(1,29),'driver phoned')$$,'one salary week and one cashing week');
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(1,1),public.wk(1,8),'driver phoned')$$,'one salary week and one cashing week');
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(1,-13),public.wk(1,-6),'driver phoned')$$,'has already passed');
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(1,1),public.wk(2,22),'driver phoned')$$,'same vehicle');
SELECT public.test_raises($$SELECT public._apply_week_swap(public.wk(1,1),public.wk(1,22),'admin','x')$$,'permission denied');
SELECT public.test_raises($$SELECT public.swap_cashing_weeks(public.wk(1,1),public.wk(1,22))$$,'Refresh the app');

-- A recorded cashing can't be swapped.
RESET ROLE;
UPDATE public.expected_cashings SET status='recorded' WHERE id=public.wk(2,1);
SET ROLE authenticated;
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(2,1),public.wk(2,22),'driver phoned')$$,'must still be pending');
-- Weeks before the driver started can't be swapped.
RESET ROLE;
UPDATE public.drivers SET hire_date=CURRENT_DATE+10 WHERE name='D2';
SET ROLE authenticated;
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(2,8),public.wk(2,22),'driver phoned')$$,'before D2 started');
-- A cycle with two salary weeks must be fixed first.
RESET ROLE;
UPDATE public.drivers SET hire_date=CURRENT_DATE-90 WHERE name='D2';
UPDATE public.expected_cashings SET is_salary_week=true WHERE id=public.wk(2,15);
SET ROLE authenticated;
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(2,8),public.wk(2,22),'driver phoned')$$,'has 2 salary weeks');

-- Outsider and read-only guest can't swap.
SELECT public.as_user('33333333-3333-3333-3333-333333333333');
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(1,1),public.wk(1,22),'driver phoned')$$,'Access denied');
SELECT public.as_user('22222222-2222-2222-2222-222222222222');
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(1,1),public.wk(1,22),'driver phoned')$$,'Access denied');

-- ─── Driver request → approval ───────────────────────────────────────────────
SELECT public.as_user('d2d2d2d2-0000-0000-0000-000000000002');
SELECT public.test_raises($$SELECT public.request_week_swap(public.wk(1,1),'cash issue')$$,'isn''t on your vehicle');
SELECT public.as_user('d1d1d1d1-0000-0000-0000-000000000001');
SELECT public.test_raises($$INSERT INTO public.driver_swap_requests(workspace_id,driver_id,cashing_id_1,cashing_id_2)
    VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','0000000d-0000-0000-0000-000000000001',public.wk(1,1),public.wk(1,22))$$,'row-level security');
SELECT public.test_raises($$SELECT public.request_week_swap(public.wk(1,22),'x')$$,'There is no salary week');
SELECT public.request_week_swap(public.wk(1,1),'cash issue');
SELECT public.test_assert((SELECT cashing_id_2=public.wk(1,22) AND status='pending' FROM public.driver_swap_requests),'server picked the cycle salary week');
SELECT public.test_raises($$SELECT public.request_week_swap(public.wk(1,8),'again')$$,'already have a swap request');
-- A driver can't approve their own request.
SELECT public.test_raises($$SELECT public.approve_swap_request((SELECT id FROM public.driver_swap_requests LIMIT 1))$$,'Access denied');

SELECT public.as_user('11111111-1111-1111-1111-111111111111');
SELECT public.approve_swap_request((SELECT id FROM public.driver_swap_requests LIMIT 1));
SELECT public.test_assert(public.flags(1,1)='true/0' AND public.flags(1,22)='false/500','approved swap moved salary and target');
SELECT public.test_assert((SELECT count(*)=1 FROM public.week_swaps WHERE status='active' AND source='driver'
    AND driver_id='0000000d-0000-0000-0000-000000000001' AND payback_target_zmw=500 AND reason='cash issue'),'swap recorded');
SELECT public.test_assert((SELECT status='approved' AND reviewed_by=auth.uid() AND swap_id IS NOT NULL FROM public.driver_swap_requests),'request approved');
SELECT public.test_raises($$SELECT public.approve_swap_request((SELECT id FROM public.driver_swap_requests LIMIT 1))$$,'already been approved');
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(1,8),public.wk(1,1),'again')$$,'already been swapped');
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(1,15),public.wk(1,1),'again')$$,'already been swapped');

-- A rebuild (generate_expected_cashings deletes pending future weeks) is blocked.
SELECT public.test_raises($$DELETE FROM public.expected_cashings WHERE vehicle_id='0000000a-0000-0000-0000-000000000001' AND expected_date>=CURRENT_DATE AND status='pending'$$,'open salary-week swap');

-- Drivers see their own swap; other drivers and outsiders don't.
SELECT public.as_user('d1d1d1d1-0000-0000-0000-000000000001');
SELECT public.test_assert((SELECT count(*)=1 FROM public.week_swaps),'driver sees own swap');
SELECT public.as_user('d2d2d2d2-0000-0000-0000-000000000002');
SELECT public.test_assert((SELECT count(*)=0 FROM public.week_swaps) AND (SELECT count(*)=0 FROM public.driver_swap_requests),'other driver sees nothing');
SELECT public.as_user('33333333-3333-3333-3333-333333333333');
SELECT public.test_assert((SELECT count(*)=0 FROM public.week_swaps) AND (SELECT count(*)=0 FROM public.driver_swap_requests)
    AND (SELECT count(*)=0 FROM public.driver_advances),'outsider sees nothing');

-- ─── Cancel, then a stale request, then an admin swap on the driver's behalf ──
SELECT public.as_user('11111111-1111-1111-1111-111111111111');
SELECT public.test_raises($$SELECT public.cancel_week_swap((SELECT id FROM public.week_swaps LIMIT 1),'')$$,'reason for cancelling');
SELECT public.cancel_week_swap((SELECT id FROM public.week_swaps LIMIT 1),'driver changed their mind');
SELECT public.test_assert(public.flags(1,1)='false/500' AND public.flags(1,22)='true/0','cancel restored both weeks');
SELECT public.test_assert((SELECT count(*)=0 FROM public.expected_cashings WHERE swap_id IS NOT NULL),'cancel released the weeks');

SELECT public.as_user('d1d1d1d1-0000-0000-0000-000000000001');
SELECT public.request_week_swap(public.wk(1,8),'still short');
SELECT public.as_user('11111111-1111-1111-1111-111111111111');
SELECT public.admin_swap_weeks(public.wk(1,1),public.wk(1,22),'Driver phoned: phone stolen, cannot cash');
SELECT public.test_assert((SELECT source='admin' AND driver_id='0000000d-0000-0000-0000-000000000001' AND created_by=auth.uid()
    FROM public.week_swaps WHERE status='active'),'admin swap recorded on behalf of the driver');
SELECT public.test_assert((SELECT status='rejected' AND rejection_notes LIKE '%recorded a swap for you%'
    FROM public.driver_swap_requests WHERE reason='still short'),'driver''s pending request closed');
SELECT public.test_assert(public.flags(1,1)='true/0' AND public.flags(1,22)='false/500','admin swap applied');

-- Taking the vehicle off the road settles the swap (neither week reached → cancelled) and then deletes.
UPDATE public.vehicles SET status='inactive' WHERE plate='V1';
SELECT public.test_assert((SELECT status='cancelled' AND closing_note LIKE '%vehicle deactivation%' FROM public.week_swaps WHERE source='admin'),'deactivation settled the swap');
SELECT public.test_assert((SELECT count(*)=0 FROM public.expected_cashings WHERE vehicle_id='0000000a-0000-0000-0000-000000000001' AND expected_date>=CURRENT_DATE),'future weeks removed');
SELECT public.test_assert((SELECT count(*)=0 FROM public.driver_advances),'no advance when the swap never took effect');

-- ─── Handover after the driver took salary early ─────────────────────────────
-- V3 week 1 was 5 days ago and unpaid: the driver swaps it for week 4.
SELECT public.admin_swap_weeks(public.wk(3,-5),public.wk(3,16),'Could not cash last week');
SELECT public.test_assert(public.flags(3,-5)='true/0' AND public.flags(3,16)='false/500','last week became the salary week');
SELECT public.test_raises($$SELECT public.admin_swap_weeks(public.wk(3,9),public.wk(3,44),'next cycle')$$,'same 4-week cycle');
SELECT public.settle_week_swaps_for_handover('0000000a-0000-0000-0000-000000000003',CURRENT_DATE);
SELECT public.test_assert((SELECT status='settled' AND advance_id IS NOT NULL FROM public.week_swaps WHERE vehicle_id='0000000a-0000-0000-0000-000000000003'),'swap settled with an advance');
SELECT public.test_assert((SELECT driver_id='0000000d-0000-0000-0000-000000000003' AND amount_zmw=500 AND remaining_balance_zmw=500
    AND repayment_type='cash' AND status='active' FROM public.driver_advances),'outgoing driver owes the payback week');
SELECT public.test_assert(public.flags(3,-5)='true/0' AND public.flags(3,16)='true/0','past week kept, future salary week restored');
-- Rebuilding is now allowed.
DELETE FROM public.expected_cashings WHERE vehicle_id='0000000a-0000-0000-0000-000000000003' AND expected_date>=CURRENT_DATE AND status='pending';
SELECT public.test_assert((SELECT count(*)>=3 FROM public.activity_events WHERE entity_table='week_swaps'),'swaps appear in the activity log');

RESET ROLE;
SELECT 'week_swaps tests passed' AS result;
