package xyz.erupt.docker;

import java.util.Date;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.transaction.Transactional;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import xyz.erupt.upms.helper.UpmsSecurityHelper;
import xyz.erupt.upms.model.EruptUser;

/** Only in the disposable lab build. The standard login and profile APIs stay unchanged. */
@Profile("skydive-lab")
@RestController
public class LabRegistration {
    @PersistenceContext private EntityManager db;

    public record Entry(String account, String name, String password) {}

    @PostMapping("/lab/register")
    @Transactional
    public void register(@RequestHeader("X-Lab-Invite") String invite, @RequestBody Entry entry) {
        if (invite.isBlank() || !invite.equals(System.getenv("LAB_INVITE")))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        if (entry.account() == null || !entry.account().matches("sky[a-z0-9]{4,16}") ||
            entry.name() == null || !entry.name().matches("[a-zA-Z0-9一-龥 ]{2,24}") ||
            entry.password() == null || !entry.password().matches("[0-9a-f]{32}"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        EruptUser user = new EruptUser();
        user.setAccount(entry.account());
        user.setName(entry.name());
        user.setIsAdmin(false);
        user.setStatus(true);
        user.setCreateTime(new Date());
        user.setResetPwdTime(new Date());
        user.setEncrypt(true);
        UpmsSecurityHelper.applyPassword(user, entry.password(), true);
        db.persist(user);
    }
}
