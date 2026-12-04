-- GH-196: los precios de habitación y supletoria admiten decimales.
-- Eran INT y MySQL redondeaba al guardar (p. ej. 250 € / 3 noches = 83,33 -> 83).
-- 4 decimales para que precio por noche x noches vuelva al total exacto en céntimos
-- (83,3333 x 3 = 249,9999 -> 250,00); con 2 saldría 249,99.
-- Los valores ya guardados no cambian: lo que se redondeó al guardar no se recupera.
ALTER TABLE casademiranda.booking_room
  MODIFY COLUMN price DECIMAL(10,4) NOT NULL;
ALTER TABLE casademiranda.booking_room_extra_bed
  MODIFY COLUMN price_bed DECIMAL(10,4) NOT NULL;
