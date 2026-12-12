-- 수강권 이전 (2026-12-12)
-- 배경: 회원이 계정을 바꿀 때 '기존 구매 삭제 → 새 계정에 0원 수강권 부여'로 옮기다 보니
--       결제 금액이 매출·구매 이력에서 빠졌다(12/11 강의 157, 289만 원 건).
-- admin_transfer_purchase — 구매 행을 지우지 않고 user_id 만 다른 회원으로 옮긴다.
--   결제 금액·결제 키·구매일·만료일·유입 경로는 그대로. 묶음으로 받은 전자책(bundle_parent_id)도 같이 옮긴다.
--   이력은 purchase_audit_logs(action='transfer')에 남는다. 기존 데이터·정책은 바꾸지 않는다.

CREATE OR REPLACE FUNCTION admin_transfer_purchase(p_purchase_id INTEGER, p_to_user UUID, p_reason TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row purchases%ROWTYPE;
  v_moved INTEGER[];
BEGIN
  IF NOT is_admin() THEN
    RAISE EXCEPTION '관리자만 수강권을 이전할 수 있습니다.';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION '이전 사유를 입력해주세요.';
  END IF;

  SELECT * INTO v_row FROM purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '구매 내역을 찾을 수 없습니다.';
  END IF;
  IF v_row.bundle_parent_id IS NOT NULL THEN
    RAISE EXCEPTION '묶음으로 받은 항목입니다. 원래 구매(강의)를 이전하면 함께 옮겨집니다.';
  END IF;
  IF v_row.user_id = p_to_user THEN
    RAISE EXCEPTION '같은 회원에게는 이전할 수 없습니다.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_to_user) THEN
    RAISE EXCEPTION '받을 회원을 찾을 수 없습니다.';
  END IF;

  -- 받을 회원이 같은 강의·전자책을 아직 쓸 수 있는 상태로 갖고 있으면 막는다(중복 수강권 방지)
  IF EXISTS (
    SELECT 1 FROM purchases
    WHERE user_id = p_to_user
      AND ((v_row.course_id IS NOT NULL AND course_id = v_row.course_id)
        OR (v_row.ebook_id IS NOT NULL AND ebook_id = v_row.ebook_id))
      AND (expires_at IS NULL OR expires_at > now())
  ) THEN
    RAISE EXCEPTION '받을 회원이 이미 이 수강권을 갖고 있습니다. 그쪽 수강권(0원 부여분 등)을 먼저 정리해주세요.';
  END IF;

  WITH moved AS (
    UPDATE purchases SET user_id = p_to_user
    WHERE id = p_purchase_id OR bundle_parent_id = p_purchase_id
    RETURNING id
  )
  SELECT array_agg(id ORDER BY id) INTO v_moved FROM moved;

  INSERT INTO purchase_audit_logs (action, purchase_id, actor_id, before, after)
  VALUES ('transfer', p_purchase_id, auth.uid(),
          jsonb_build_object('user_id', v_row.user_id),
          jsonb_build_object('user_id', p_to_user, 'reason', trim(p_reason), 'moved_ids', to_jsonb(v_moved)));

  RETURN jsonb_build_object('id', p_purchase_id, 'moved_ids', to_jsonb(v_moved));
END;
$$;

REVOKE ALL ON FUNCTION admin_transfer_purchase(INTEGER, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_transfer_purchase(INTEGER, UUID, TEXT) TO authenticated;
