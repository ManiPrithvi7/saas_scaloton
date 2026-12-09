export async function sendCredentialsEmail(params: {
  email: string;
  name: string;
  userId: string;
  password: string;
  loginUrl: string;
}): Promise<void> {
  const body = `
Hello ${params.name},

Your FlowOS account has been created.

Login ID: ${params.userId}
Password: ${params.password}
Login URL: ${params.loginUrl}

Please change your password after first login.
  `.trim();

  if (process.env.NODE_ENV === "development" || !process.env.TEAM_EMAIL_ENABLED) {
    console.info("=== INVITE CREDENTIALS ===");
    console.info(`To: ${params.email}`);
    console.info(body);
    console.info("==========================");
    return;
  }

  // Prod: plug SMTP/SendGrid/SES here when TEAM_EMAIL_ENABLED=true
  console.info(JSON.stringify({ type: "team_credentials", to: params.email, userId: params.userId }));
}
