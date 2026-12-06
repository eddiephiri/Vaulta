-- Creating a workspace from the app failed:
--   1. workspaces had no `description` column (the app and Settings send one).
--   2. No RLS policy allows clients to INSERT into workspaces or to add their
--      own owner row in workspace_users, and the new row is invisible to the
--      creator until that membership exists.
-- Fix: add the column and create workspace + owner membership atomically in a
-- SECURITY DEFINER function bound to auth.uid().

ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS description TEXT;

CREATE OR REPLACE FUNCTION public.create_workspace(p_name TEXT, p_description TEXT DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_id  UUID;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;
    -- Drivers sign in to the driver portal only; they must not own workspaces.
    IF coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'driver' THEN
        RAISE EXCEPTION 'Access denied';
    END IF;
    IF p_name IS NULL OR length(trim(p_name)) = 0 THEN
        RAISE EXCEPTION 'Workspace name is required';
    END IF;

    INSERT INTO public.workspaces (name, description)
    VALUES (trim(p_name), nullif(trim(coalesce(p_description, '')), ''))
    RETURNING id INTO v_id;

    UPDATE public.workspace_users
       SET last_active_workspace = false
     WHERE user_id = v_uid;

    INSERT INTO public.workspace_users (workspace_id, user_id, role, last_active_workspace)
    VALUES (v_id, v_uid, 'owner', true);

    RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_workspace(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_workspace(TEXT, TEXT) TO authenticated;

-- Let PostgREST see the new column/function immediately.
NOTIFY pgrst, 'reload schema';
