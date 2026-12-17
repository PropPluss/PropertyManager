// Test-only Supabase Auth boundary. Application account logic remains the real user service.
// Credentials and accounts exist only in this fixture's memory/PostgreSQL instance.
const { randomUUID } = require('node:crypto');
const { createUserService } = require('../services/users');

async function createTestAuth({ as, actors }) {
  const passwords = new Map(Object.values(actors).map(id => [id, 'Fixture-pass-123!']));
  async function getUser(id) {
    const { rows } = await as('owner', 'select * from auth.users where id=$1', [id]);
    if (!rows.length) return null;
    const row = rows[0];
    return { id:row.id, email:row.email, app_metadata:row.raw_app_meta_data,
      user_metadata:row.raw_user_meta_data, banned_until:row.banned_until, created_at:'2026-01-01T00:00:00Z' };
  }
  function session(user) {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    return { user, access_token:`${encode({alg:'HS256'})}.${encode({sub:user.id,exp:Math.floor(Date.now()/1000)+3600,app_metadata:user.app_metadata})}.c2ln`,
      refresh_token:`fixture-${user.id}`, token_type:'bearer', expires_in:3600 };
  }
  async function login(email, password) {
    const { rows } = await as('owner', 'select id from auth.users where email=$1', [email]);
    const id = rows[0]?.id;
    if (!id || passwords.get(id) !== password) return null;
    const user = await getUser(id);
    if (user.app_metadata.account_disabled || Date.parse(user.banned_until)>Date.now()) return null;
    return session(user);
  }
  const adminClient = { auth:{ admin:{
    getUserById: async id => { const user=await getUser(id); return user ? {data:{user},error:null} : {data:{},error:{status:404}}; },
    listUsers: async () => {
      const { rows }=await as('owner','select id from auth.users order by email');
      return {data:{users:await Promise.all(rows.map(row=>getUser(row.id))),lastPage:1},error:null};
    },
    createUser: async attributes => {
      const { rows }=await as('owner','select id from auth.users where email=$1',[attributes.email]);
      if(rows.length) return {data:{},error:{code:'email_exists'}};
      const id=randomUUID();
      await as('owner','insert into auth.users values ($1,$2,$3,$4,null)',[id,attributes.email,attributes.app_metadata,attributes.user_metadata]);
      passwords.set(id,attributes.password);
      return {data:{user:await getUser(id)},error:null};
    },
    updateUserById: async (id, attributes) => {
      const previous=await getUser(id);
      if(!previous) return {data:{},error:{status:404}};
      const banned=attributes.ban_duration==='none' ? null : attributes.ban_duration ? '2126-01-01T00:00:00Z' : previous.banned_until;
      await as('owner','update auth.users set email=$2,raw_app_meta_data=$3,raw_user_meta_data=$4,banned_until=$5 where id=$1',
        [id,attributes.email||previous.email,{...previous.app_metadata,...attributes.app_metadata},{...previous.user_metadata,...attributes.user_metadata},banned]);
      if(attributes.password) passwords.set(id,attributes.password);
      return {data:{user:await getUser(id)},error:null};
    },
  }}};
  const userService=createUserService({adminClient,url:'https://auth-fixture.invalid',publicKey:'sb_publishable_fixture',
    fetchImpl:async(input,options)=>{
      if(new URL(input).pathname.endsWith('/logout')) return new Response(null,{status:204});
      const {email,password}=JSON.parse(options.body), result=await login(email,password);
      return result ? Response.json(result) : Response.json({code:'invalid_credentials',msg:'Invalid credentials'},
        {status:400,headers:{'x-supabase-api-version':'2024-01-01'}});
    },
  });
  return { userService, getUser, session, login, passwords };
}
module.exports={ createTestAuth };
