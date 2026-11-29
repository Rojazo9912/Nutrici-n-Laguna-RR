-- Apply once, after 07. Comercio por WhatsApp Business: pedidos con reserva FEFO sin pasarela activa,
-- confirmación/cancelación administrativa auditada y configuración comercial de WhatsApp.
BEGIN;

CREATE FUNCTION public.create_whatsapp_order(
  p_key UUID,
  p_hash TEXT,
  p_guest TEXT,
  p_user UUID,
  p_items JSONB,
  p_customer JSONB,
  p_coupon TEXT,
  p_privacy TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  o public.orders;
  quote JSONB;
  item RECORD;
  lot RECORD;
  remaining INT;
  take INT;
BEGIN
  PERFORM pg_advisory_xact_lock(7142026);
  SELECT * INTO o FROM public.orders WHERE checkout_key = p_key;
  IF FOUND THEN
    IF o.guest_hash IS DISTINCT FROM p_guest OR o.request_hash IS DISTINCT FROM p_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT';
    END IF;
    RETURN to_jsonb(o);
  END IF;

  PERFORM public.expire_orders();

  IF (SELECT COUNT(*) FROM public.orders WHERE guest_hash = p_guest AND created_at > NOW() - INTERVAL '1 hour') >= 10 THEN
    RAISE EXCEPTION 'RATE_LIMIT';
  END IF;

  IF p_privacy IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.site_content
    WHERE key = 'privacidad'
      AND content->>'version' = p_privacy
      AND LENGTH(TRIM(content->>'body')) > 0
  ) THEN
    RAISE EXCEPTION 'PRIVACY_UNAVAILABLE';
  END IF;

  PERFORM 1 FROM public.products
    WHERE id IN (
      SELECT product_id FROM public.product_variants
      WHERE id IN (SELECT (x->>'variantId')::UUID FROM jsonb_array_elements(p_items) x)
    )
    ORDER BY id FOR SHARE;

  PERFORM 1 FROM public.product_variants
    WHERE id IN (SELECT (x->>'variantId')::UUID FROM jsonb_array_elements(p_items) x)
    ORDER BY id FOR UPDATE;

  IF COALESCE(p_coupon, '') <> '' THEN
    PERFORM 1 FROM public.coupons WHERE code = UPPER(TRIM(p_coupon)) FOR UPDATE;
  END IF;

  quote := public.quote_order(p_items, p_coupon);

  INSERT INTO public.orders(
    user_id, subtotal, discount, shipping_cost, total,
    shipping_address, customer_email, customer_phone, payment_method,
    checkout_key, request_hash, guest_hash, coupon_id,
    payment_expires_at, reserved_until, privacy_version, consent_at
  )
  VALUES(
    p_user,
    (quote->>'subtotal')::NUMERIC,
    (quote->>'discount')::NUMERIC,
    (quote->>'shipping')::NUMERIC,
    (quote->>'total')::NUMERIC,
    p_customer - 'email',
    p_customer->>'email',
    p_customer->>'phone',
    'whatsapp',
    p_key,
    p_hash,
    p_guest,
    (quote->>'couponId')::UUID,
    NOW() + INTERVAL '24 hours',
    NOW() + INTERVAL '24 hours',
    p_privacy,
    NOW()
  )
  RETURNING * INTO o;

  FOR item IN SELECT * FROM jsonb_to_recordset(quote->'items') AS x("variantId" UUID, name TEXT, variant TEXT, price NUMERIC, quantity INT) LOOP
    INSERT INTO public.order_items(order_id, variant_id, product_name, variant_name, price_at_purchase, quantity)
    VALUES(o.id, item."variantId", item.name, item.variant, item.price, item.quantity);

    UPDATE public.product_variants SET stock_reserved = stock_reserved + item.quantity WHERE id = item."variantId";

    IF (SELECT p.is_consumable FROM public.products p JOIN public.product_variants v ON v.product_id = p.id WHERE v.id = item."variantId") THEN
      remaining := item.quantity;
      FOR lot IN
        SELECT * FROM public.inventory_lots
        WHERE variant_id = item."variantId"
          AND is_active
          AND expiration_date > CURRENT_DATE
          AND quantity > reserved_quantity
        ORDER BY expiration_date, id FOR UPDATE
      LOOP
        take := LEAST(remaining, lot.quantity - lot.reserved_quantity);
        INSERT INTO public.order_lot_allocations VALUES(o.id, lot.id, take);
        UPDATE public.inventory_lots SET reserved_quantity = reserved_quantity + take WHERE id = lot.id;
        remaining := remaining - take;
        EXIT WHEN remaining = 0;
      END LOOP;
      IF remaining <> 0 THEN RAISE EXCEPTION 'INSUFFICIENT_LOTS'; END IF;
    END IF;
  END LOOP;

  IF o.coupon_id IS NOT NULL THEN
    UPDATE public.coupons SET times_used = COALESCE(times_used, 0) + 1 WHERE id = o.coupon_id;
  END IF;

  RETURN to_jsonb(o);
END $$;

CREATE FUNCTION public.confirm_whatsapp_payment(
  p_order UUID,
  p_actor UUID,
  p_reference TEXT
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  o public.orders%ROWTYPE;
  item RECORD;
  a RECORD;
  v_ref TEXT := TRIM(COALESCE(p_reference, ''));
BEGIN
  PERFORM public.assert_admin(p_actor);
  IF LENGTH(v_ref) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'REFERENCE_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(7142026);
  SELECT * INTO o FROM public.orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;

  IF o.payment_method <> 'whatsapp' OR o.status <> 'pendiente' OR o.payment_review_required OR o.inventory_committed THEN
    RAISE EXCEPTION 'INVALID_TRANSITION';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.order_items oi
    JOIN public.product_variants pv ON pv.id = oi.variant_id
    JOIN public.products p ON p.id = pv.product_id
    WHERE oi.order_id = o.id
      AND (p.commercial_status <> 'activo' OR p.regulatory_status <> 'aprobado')
  ) THEN
    RAISE EXCEPTION 'PRODUCT_UNAVAILABLE';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.order_lot_allocations allocation
    JOIN public.inventory_lots l ON l.id = allocation.lot_id
    WHERE allocation.order_id = o.id
      AND (NOT l.is_active OR l.expiration_date <= CURRENT_DATE)
  ) THEN
    RAISE EXCEPTION 'INSUFFICIENT_LOTS';
  END IF;

  INSERT INTO public.payments(order_id, provider, transaction_id, status, amount, provider_updated_at)
  VALUES(o.id, 'whatsapp_manual', 'WA-' || o.id::TEXT, 'approved', o.total, NOW());

  FOR item IN SELECT * FROM public.order_items WHERE order_id = o.id ORDER BY variant_id LOOP
    UPDATE public.product_variants
      SET stock_available = stock_available - item.quantity,
          stock_reserved = stock_reserved - item.quantity
      WHERE id = item.variant_id;
    INSERT INTO public.inventory_movements(variant_id, movement_type, quantity, notes, created_by)
    VALUES(item.variant_id, 'salida', item.quantity, 'Pedido WhatsApp #' || o.order_number || ' (' || v_ref || ')', p_actor);
  END LOOP;

  FOR a IN SELECT * FROM public.order_lot_allocations WHERE order_id = o.id ORDER BY lot_id LOOP
    UPDATE public.inventory_lots
      SET quantity = quantity - a.quantity,
          reserved_quantity = reserved_quantity - a.quantity
      WHERE id = a.lot_id;
  END LOOP;

  UPDATE public.orders
    SET status = 'pagado',
        inventory_committed = TRUE,
        updated_at = NOW()
    WHERE id = o.id;

  INSERT INTO public.admin_audit_logs(admin_user_id, action, entity_type, entity_id, payload)
  VALUES(p_actor, 'confirm_whatsapp_payment', 'orders', o.id, jsonb_build_object('order_number', o.order_number, 'reference', v_ref, 'total', o.total));
END $$;

CREATE FUNCTION public.cancel_whatsapp_order(
  p_order UUID,
  p_actor UUID,
  p_reason TEXT
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  o public.orders%ROWTYPE;
  item RECORD;
  a RECORD;
  v_reason TEXT := TRIM(COALESCE(p_reason, ''));
BEGIN
  PERFORM public.assert_admin(p_actor);
  IF LENGTH(v_reason) NOT BETWEEN 3 AND 250 THEN
    RAISE EXCEPTION 'NOTES_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(7142026);
  SELECT * INTO o FROM public.orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;

  IF o.status <> 'pendiente' OR o.inventory_committed THEN
    RAISE EXCEPTION 'INVALID_TRANSITION';
  END IF;

  FOR item IN SELECT * FROM public.order_items WHERE order_id = o.id ORDER BY variant_id LOOP
    IF item.variant_id IS NOT NULL THEN
      UPDATE public.product_variants SET stock_reserved = GREATEST(0, stock_reserved - item.quantity) WHERE id = item.variant_id;
    END IF;
  END LOOP;

  FOR a IN SELECT * FROM public.order_lot_allocations WHERE order_id = o.id ORDER BY lot_id LOOP
    UPDATE public.inventory_lots SET reserved_quantity = GREATEST(0, reserved_quantity - a.quantity) WHERE id = a.lot_id;
  END LOOP;

  IF o.coupon_id IS NOT NULL THEN
    UPDATE public.coupons SET times_used = GREATEST(0, COALESCE(times_used, 0) - 1) WHERE id = o.coupon_id;
  END IF;

  UPDATE public.orders SET status = 'cancelado', updated_at = NOW() WHERE id = o.id;

  INSERT INTO public.admin_audit_logs(admin_user_id, action, entity_type, entity_id, payload)
  VALUES(p_actor, 'cancel_whatsapp_order', 'orders', o.id, jsonb_build_object('order_number', o.order_number, 'reason', v_reason));
END $$;

CREATE FUNCTION public.save_whatsapp_config(
  p_actor UUID,
  p_phone TEXT,
  p_catalog_id TEXT,
  p_welcome TEXT,
  p_enabled BOOLEAN
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_phone TEXT := REGEXP_REPLACE(COALESCE(p_phone, ''), '[^0-9]', '', 'g');
  v_catalog TEXT := NULLIF(TRIM(COALESCE(p_catalog_id, '')), '');
  v_welcome TEXT := COALESCE(NULLIF(TRIM(COALESCE(p_welcome, '')), ''), 'Hola Nutrición Laguna RR, me interesa recibir asesoría sobre sus suplementos.');
BEGIN
  PERFORM public.assert_admin(p_actor);
  IF v_phone <> '' AND LENGTH(v_phone) NOT BETWEEN 10 AND 15 THEN
    RAISE EXCEPTION 'INVALID_PHONE';
  END IF;
  IF v_catalog IS NOT NULL AND v_catalog !~ '^[0-9]{5,30}$' THEN
    RAISE EXCEPTION 'INVALID_CATALOG_ID';
  END IF;
  IF LENGTH(v_welcome) > 300 THEN
    RAISE EXCEPTION 'INVALID_CONTENT';
  END IF;

  INSERT INTO public.site_content(key, content, page, updated_at)
  VALUES(
    'whatsapp',
    jsonb_build_object(
      'phone', v_phone,
      'catalog_id', COALESCE(v_catalog, ''),
      'welcome_message', v_welcome,
      'enabled', COALESCE(p_enabled, TRUE)
    ),
    'whatsapp',
    NOW()
  )
  ON CONFLICT(key) DO UPDATE SET content = EXCLUDED.content, updated_at = NOW();

  INSERT INTO public.admin_audit_logs(admin_user_id, action, entity_type, payload)
  VALUES(p_actor, 'save_whatsapp_config', 'site_content', jsonb_build_object('phone', v_phone, 'catalog_id', v_catalog, 'enabled', COALESCE(p_enabled, TRUE)));
END $$;

DROP POLICY content_public ON public.site_content;
CREATE POLICY content_public ON public.site_content FOR SELECT TO anon, authenticated
  USING (key IN ('privacidad','terminos','derechos-arco','regulacion-cofepris','faq','envios','devoluciones','contacto','whatsapp'));

REVOKE ALL ON FUNCTION
  public.create_whatsapp_order(UUID,TEXT,TEXT,UUID,JSONB,JSONB,TEXT,TEXT),
  public.confirm_whatsapp_payment(UUID,UUID,TEXT),
  public.cancel_whatsapp_order(UUID,UUID,TEXT),
  public.save_whatsapp_config(UUID,TEXT,TEXT,TEXT,BOOLEAN)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.create_whatsapp_order(UUID,TEXT,TEXT,UUID,JSONB,JSONB,TEXT,TEXT),
  public.confirm_whatsapp_payment(UUID,UUID,TEXT),
  public.cancel_whatsapp_order(UUID,UUID,TEXT),
  public.save_whatsapp_config(UUID,TEXT,TEXT,TEXT,BOOLEAN)
TO service_role;

COMMIT;
