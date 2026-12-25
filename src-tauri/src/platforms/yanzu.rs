#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Channel {
    Standard,
    Personal,
}

impl Channel {
    // Only these exact HTTPS bases may use the corresponding process secret.
    pub(crate) fn from_base(base: &str) -> Option<Self> {
        match base.trim().trim_end_matches('/') {
            "https://api.yanzuai.xyz" | "https://api.yanzuai.xyz/v1" => Some(Self::Standard),
            "https://api.yanzuai.xyz/personal/v1" => Some(Self::Personal),
            _ => None,
        }
    }

    pub(crate) fn env_key(self) -> Option<String> {
        let name = match self {
            Self::Standard => "YANZU_API_KEY",
            Self::Personal => "YANZU_VIDEO_KEY",
        };
        std::env::var(name)
            .ok()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn yanzu_keys_are_bound_to_the_exact_endpoint() {
        assert_eq!(
            Channel::from_base("https://api.yanzuai.xyz/v1/"),
            Some(Channel::Standard)
        );
        assert_eq!(
            Channel::from_base("https://api.yanzuai.xyz/personal/v1"),
            Some(Channel::Personal)
        );
        for base in [
            "http://api.yanzuai.xyz/v1",
            "https://api.yanzuai.xyz.evil.test/v1",
            "https://api.yanzuai.xyz@evil.test/v1",
            "https://api.yanzuai.xyz/unrelated/v1",
        ] {
            assert_eq!(Channel::from_base(base), None);
        }
    }
}
