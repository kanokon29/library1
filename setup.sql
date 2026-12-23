-- รันใน Supabase > SQL Editor ครั้งเดียว
begin;

create table public.profiles(
  id uuid primary key references auth.users on delete cascade,
  email text, full_name text,
  role text not null default 'member' check (role in ('member','admin')),
  created_at timestamptz default now());
create table public.books(
  id uuid primary key default gen_random_uuid(),
  title text not null, author text not null, synopsis text not null,
  cover_path text, created_at timestamptz default now());
create table public.book_contents(
  book_id uuid primary key references public.books on delete cascade,
  content text not null);
create table public.loans(
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles on delete cascade,
  book_id uuid references public.books on delete set null,
  book_title text not null,
  borrowed_at timestamptz not null default now(),
  returned_at timestamptz);
create unique index one_active_loan on public.loans(user_id,book_id) where returned_at is null;

create function public.is_admin() returns boolean language sql stable security definer set search_path='' as
$$ select exists(select 1 from public.profiles where id=auth.uid() and role='admin') $$;

create function public.new_user() returns trigger language plpgsql security definer set search_path='' as
$$ begin
  insert into public.profiles(id,email,full_name) values(new.id,new.email,new.raw_user_meta_data->>'full_name');
  return new;
end $$;
create trigger on_signup after insert on auth.users for each row execute function public.new_user();
insert into public.profiles(id,email) select id,email from auth.users;

create function public.add_book(p_title text,p_author text,p_synopsis text,p_content text,p_cover text)
returns void language plpgsql security definer set search_path='' as
$$ declare v uuid; begin
  if not public.is_admin() then raise exception 'เฉพาะผู้ดูแลเท่านั้น'; end if;
  insert into public.books(title,author,synopsis,cover_path) values(p_title,p_author,p_synopsis,p_cover) returning id into v;
  insert into public.book_contents values(v,p_content);
end $$;

create function public.borrow_book(p_book uuid) returns void language plpgsql security definer set search_path='' as
$$ begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบ'; end if;
  insert into public.loans(user_id,book_id,book_title) select auth.uid(),id,title from public.books where id=p_book;
  if not found then raise exception 'ไม่พบหนังสือ'; end if;
end $$;

create function public.return_book(p_book uuid) returns void language plpgsql security definer set search_path='' as
$$ begin
  update public.loans set returned_at=now() where user_id=auth.uid() and book_id=p_book and returned_at is null;
  if not found then raise exception 'ไม่มีรายการยืมเล่มนี้'; end if;
end $$;

-- ลบหนังสือ: ปิดรายการยืมที่ค้าง แต่เก็บประวัติไว้
create function public.close_loans() returns trigger language plpgsql security definer set search_path='' as
$$ begin update public.loans set returned_at=now() where book_id=old.id and returned_at is null; return old; end $$;
create trigger before_book_delete before delete on public.books for each row execute function public.close_loans();

alter table public.profiles enable row level security;
alter table public.books enable row level security;
alter table public.book_contents enable row level security;
alter table public.loans enable row level security;

revoke all on public.profiles,public.books,public.book_contents,public.loans from anon,authenticated;
grant select on public.profiles,public.books,public.book_contents,public.loans to authenticated;
grant delete on public.books to authenticated;

create policy p_read on public.profiles for select to authenticated using (id=auth.uid() or public.is_admin());
create policy b_read on public.books for select to authenticated using (true);
create policy b_del on public.books for delete to authenticated using (public.is_admin());
create policy c_read on public.book_contents for select to authenticated using (
  public.is_admin() or exists(select 1 from public.loans l
    where l.book_id=book_contents.book_id and l.user_id=auth.uid() and l.returned_at is null));
create policy l_read on public.loans for select to authenticated using (user_id=auth.uid() or public.is_admin());

revoke execute on function public.add_book,public.borrow_book,public.return_book from public,anon;
grant execute on function public.add_book,public.borrow_book,public.return_book,public.is_admin to authenticated;

insert into storage.buckets(id,name,public) values('covers','covers',true) on conflict do nothing;
create policy cover_add on storage.objects for insert to authenticated with check (bucket_id='covers' and public.is_admin());
create policy cover_see on storage.objects for select to authenticated using (bucket_id='covers' and public.is_admin());
create policy cover_del on storage.objects for delete to authenticated using (bucket_id='covers' and public.is_admin());
commit;

-- หลังสมัครสมาชิกด้วยอีเมลของคุณแล้ว ให้รันบรรทัดนี้ (แก้อีเมลก่อน)
-- update public.profiles set role='admin' where email='you@example.com';
