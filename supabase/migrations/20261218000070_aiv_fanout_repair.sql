-- AI Visibility repair (fix brief, Part 10 rule 1): Google AI Overview and Google AI Mode do not report the searches Google ran,
-- but until now the prompt itself was stored as a "fanout" for every one of their answers. Those rows are not searches.
-- Delete them, and any fanout of any engine whose text equals the prompt that was sent. Safe to run twice.
delete from public.aiv_run_fanouts f
using public.aiv_runs r
where f.run_id = r.id
  and r.engine in ('aio', 'aim');

delete from public.aiv_run_fanouts f
using public.aiv_runs r, public.aiv_prompts p
where f.run_id = r.id
  and p.id = r.prompt_id
  and lower(trim(f.query)) = lower(trim(p.text));
